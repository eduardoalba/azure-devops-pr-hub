import {
  GitPullRequest,
  IdentityRefWithVote,
  GitCommitRef,
  CommentThreadStatus,
  CommentType,
  PullRequestStatus,
} from "azure-devops-extension-api/Git/Git";
import * as DevOps from "azure-devops-extension-sdk";
import * as React from "react";
import { StatusSize } from "azure-devops-ui/Status";
import { getClient } from "azure-devops-extension-api";
import { GitRestClient } from "azure-devops-extension-api/Git/GitClient";
import { WorkItemTrackingRestClient } from "azure-devops-extension-api/WorkItemTracking/WorkItemTrackingClient";
import { hasPullRequestFailure } from "./constants";
import {
  BranchDropDownItem,
  ReviewerVoteOption,
  IStatusIndicatorData,
  PullRequestComment,
  PullRequestPolicy,
} from "../tabs/PulRequestsTabData";
import { WebApiTagDefinition } from "azure-devops-extension-api/Core/Core";
import { USER_SETTINGS_STORE_KEY, UserPreferencesInstance } from "../common";
import { getEvaluationsPerPullRequest } from "../services/AzureGitServices";
import { EvaluationPolicyType, AzureGitModels } from "./GitModels";
import { GitRepository } from 'azure-devops-extension-api/Git/Git';
import { compare } from "../lib/date";
import { WorkItem } from "azure-devops-extension-api/WorkItemTracking/WorkItemTracking";
import { IPrReviewSnapshot, reviewMemoryStore } from "../services/ExtensionStorageService";

const BLOCKING_RELEASE_TAGS = ["hold", "do-not-merge", "wip", "blocked"];

export enum ReleaseReadiness {
  Ready = "ready",
  Attention = "attention",
  Blocked = "blocked",
}

export interface IReleaseReadinessInfo {
  status: ReleaseReadiness;
  reason: string;
}

export interface GitRepositoryModel extends GitRepository {
  isDisabled: boolean | undefined;
}

export class PullRequestModel {
  private baseHostUrl: string = "";
  public title?: string;
  public pullRequestHref?: string;
  public repositoryHref?: string;
  public sourceBranch?: BranchDropDownItem;
  public targetBranch?: BranchDropDownItem;
  public sourceBranchHref?: string;
  public targetBranchHref?: string;
  public myApprovalStatus?: ReviewerVoteOption;
  public currentUser: DevOps.IUserContext = DevOps.getUser();
  public lastCommitId?: string;
  public lastShortCommitId?: string;
  public lastCommitUrl?: string;
  public pullRequestProgressStatus?: IStatusIndicatorData;
  public lastCommitDetails: GitCommitRef | undefined;
  public isAutoCompleteSet: boolean = false;
  public workItemsCount: number = 0;
  public workItems: WorkItem[] = [];
  public comment: PullRequestComment;
  public policies: PullRequestPolicy[] = [];
  public isAllPoliciesOk: boolean = false;
  public hasFailures: boolean = false;
  public labels: WebApiTagDefinition[] = [];
  public lastVisit?: Date;
  public myLastVoteDate?: Date;
  public myLastCommentDate?: Date;
  public reviewSnapshot?: IPrReviewSnapshot;
  public readyPromise: Promise<void> = Promise.resolve();
  private loadingData: boolean = false;
  private requiredReviewers: IdentityRefWithVote[] = [];

  constructor(
    public gitPullRequest: GitPullRequest,
    public projectName: string,
    public baseUrl: string,
    public callbackState: (pullRequestModel: PullRequestModel) => void,
    private skipAsync: boolean = false
  ) {
    this.comment = new PullRequestComment();
    this.setupPullRequest();
  }

  public saveLastVisit = (): boolean => {
    try {
      if (this.gitPullRequest.status !== PullRequestStatus.Active) {
        return true;
      }

      this.lastVisit = new Date();
      const storeKey = `${USER_SETTINGS_STORE_KEY}_${this.gitPullRequest.pullRequestId}`;
      localStorage.setItem(storeKey, JSON.stringify(this.lastVisit));

      const snapshot: IPrReviewSnapshot = {
        prId: this.gitPullRequest.pullRequestId,
        lastSeenCommitId: this.lastCommitId,
        lastMyVote: this.myApprovalStatus ?? ReviewerVoteOption.NoVote,
        reviewedAt: this.lastVisit.toISOString(),
      };
      this.reviewSnapshot = snapshot;
      reviewMemoryStore.saveSnapshot(snapshot);

      return true;
    } catch (error) {
      return false;
    }
  };

  public hasNewChanges(): boolean {
    return this.hasCommitChanges() || this.hasCommentChanges() ? true : false;
  }

  public hasCommentChanges(): boolean {
    return this.lastVisit &&
      this.comment.lastUpdatedDate &&
      this.comment.lastUpdatedDate > this.lastVisit
      ? true
      : false;
  }

  public hasCommitChanges(): boolean {
    return this.lastVisit &&
      this.gitPullRequest.status === PullRequestStatus.Active &&
      this.lastVisit < this.getLastCommitDate()
      ? true
      : false;
  }

  public loadLastVisit = () => {
    if (this.gitPullRequest.status !== PullRequestStatus.Active) {
      return;
    }

    const existingSnapshot = reviewMemoryStore.getSnapshot(this.gitPullRequest.pullRequestId);
    if (existingSnapshot) {
      this.reviewSnapshot = existingSnapshot;
      // Sync if user voted directly in Azure DevOps after previously having NoVote
      if (
        this.myApprovalStatus !== undefined &&
        this.myApprovalStatus !== ReviewerVoteOption.NoVote &&
        existingSnapshot.lastMyVote === ReviewerVoteOption.NoVote
      ) {
        const updated: IPrReviewSnapshot = {
          prId: this.gitPullRequest.pullRequestId,
          lastSeenCommitId: this.lastCommitId,
          lastMyVote: this.myApprovalStatus,
          reviewedAt: new Date().toISOString(),
        };
        this.reviewSnapshot = updated;
        reviewMemoryStore.saveSnapshot(updated);
      }
    }

    const storeKey = `${USER_SETTINGS_STORE_KEY}_${this.gitPullRequest.pullRequestId}`;
    const cachedInstance = localStorage.getItem(storeKey);

    if (!cachedInstance || cachedInstance.length === 0) {
      return;
    }

    const cachedLastVisit: Date = JSON.parse(cachedInstance);
    const savedDate = new Date(cachedLastVisit.toString());

    this.lastVisit = savedDate;
  };

  public isVoteReset(): boolean {
    return (
      this.gitPullRequest.status === PullRequestStatus.Active &&
      this.myApprovalStatus === ReviewerVoteOption.NoVote &&
      this.reviewSnapshot !== undefined &&
      this.reviewSnapshot.lastMyVote !== ReviewerVoteOption.NoVote
    );
  }

  public hasNewCommitsAfterReview(): boolean {
    if (this.gitPullRequest.status !== PullRequestStatus.Active) {
      return false;
    }
    const lastCommitTime = this.getLastCommitDate().getTime();
    if (this.myLastCommentDate && this.myLastCommentDate.getTime() >= lastCommitTime) {
      return false;
    }
    if (
      this.reviewSnapshot !== undefined &&
      this.reviewSnapshot.lastSeenCommitId !== undefined &&
      this.lastCommitId !== undefined
    ) {
      return this.lastCommitId !== this.reviewSnapshot.lastSeenCommitId;
    }
    const lastReviewActivityTime = Math.max(
      this.myLastVoteDate ? this.myLastVoteDate.getTime() : 0,
      this.myLastCommentDate ? this.myLastCommentDate.getTime() : 0
    );
    if (
      this.myApprovalStatus !== undefined &&
      this.myApprovalStatus !== ReviewerVoteOption.NoVote &&
      lastReviewActivityTime > 0
    ) {
      return lastCommitTime - lastReviewActivityTime > 5000;
    }
    return false;
  }

  public isReviewedByMe(): boolean {
    return (
      this.myApprovalStatus !== undefined &&
      this.myApprovalStatus !== ReviewerVoteOption.NoVote &&
      !this.hasNewCommitsAfterReview()
    );
  }

  public isCreatedByMe(): boolean {
    return this.gitPullRequest.createdBy.id === this.currentUser.id;
  }

  public isMissingLinkedWorkItem(): boolean {
    return (this.policies || []).some(
      (p) => !p.isApproved && p.displayName.toLowerCase().indexOf("work item") > -1
    );
  }

  public hasTag(tagName: string): boolean {
    const target = tagName.toLowerCase();
    return (this.labels || []).some((l) => l.name.toLowerCase() === target);
  }

  public needsMyAttention(): boolean {
    if (
      this.gitPullRequest.status !== PullRequestStatus.Active ||
      this.gitPullRequest.isDraft ||
      this.isCreatedByMe()
    ) {
      return false;
    }
    if (
      this.isVoteReset() ||
      this.hasNewCommitsAfterReview() ||
      this.comment.authorRepliedToMe
    ) {
      return true;
    }
    if (
      this.comment.waitingAuthorReply ||
      (this.gitPullRequest.reviewers || []).some(
        (r) => r.vote === ReviewerVoteOption.WaitingForAuthor
      )
    ) {
      return false;
    }
    return !this.isReviewedByMe();
  }

  public getStatusPriority(): number {
    if (this.isVoteReset() || this.hasNewCommitsAfterReview() || this.comment.authorRepliedToMe) {
      return 0;
    }
    if (this.hasFailures || (this.gitPullRequest.reviewers || []).some((r) => r.vote === ReviewerVoteOption.Rejected)) {
      return 2;
    }
    if (this.getReleaseReadiness().status === ReleaseReadiness.Ready) {
      return 5;
    }
    if (this.gitPullRequest.isDraft) {
      return 6;
    }
    if (
      this.comment.waitingAuthorReply ||
      (this.gitPullRequest.reviewers || []).some((r) => r.vote === ReviewerVoteOption.WaitingForAuthor)
    ) {
      return 3;
    }
    if (this.isReviewedByMe()) {
      return 4;
    }
    return 1;
  }

  public getReleaseReadiness(): IReleaseReadinessInfo {
    if (this.gitPullRequest.isDraft) {
      return { status: ReleaseReadiness.Blocked, reason: "PR is Draft" };
    }
    if (this.hasFailures) {
      return { status: ReleaseReadiness.Blocked, reason: "Merge conflict or policy failure" };
    }

    const reviewers = this.gitPullRequest.reviewers || [];
    if (reviewers.some((r) => r.vote === ReviewerVoteOption.Rejected)) {
      return { status: ReleaseReadiness.Blocked, reason: "Rejected by reviewer" };
    }
    if (reviewers.some((r) => r.vote === ReviewerVoteOption.WaitingForAuthor)) {
      return { status: ReleaseReadiness.Blocked, reason: "Waiting for author" };
    }

    const blockingTag = this.labels.find((l) =>
      BLOCKING_RELEASE_TAGS.includes(l.name.toLowerCase())
    );
    if (blockingTag) {
      return { status: ReleaseReadiness.Blocked, reason: `Blocking tag: ${blockingTag.name}` };
    }

    const attentionReasons: string[] = [];
    if (this.isMissingLinkedWorkItem()) {
      attentionReasons.push("Missing linked Work Item");
    } else if (!this.isAllPoliciesOk) {
      attentionReasons.push("Pending policies/builds");
    }
    if (
      this.requiredReviewers.some(
        (r) =>
          r.vote !== ReviewerVoteOption.Approved &&
          r.vote !== ReviewerVoteOption.ApprovedWithSuggestions
      )
    ) {
      attentionReasons.push("Missing required approval");
    }

    if (UserPreferencesInstance.overrideRepoApprovalRules) {
      const minApprovals = UserPreferencesInstance.minApprovalsForReady ?? 1;
      if (minApprovals > 0) {
        const selectedIds = UserPreferencesInstance.countedReviewerIds || [];
        const filterRaw = (UserPreferencesInstance.countedReviewers || "").trim();
        const allowedTokens = filterRaw
          ? filterRaw
              .split(",")
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean)
          : [];

        const countedApprovals = reviewers.filter((r) => {
          if (
            r.vote !== ReviewerVoteOption.Approved &&
            r.vote !== ReviewerVoteOption.ApprovedWithSuggestions
          ) {
            return false;
          }
          if (r.id === this.gitPullRequest.createdBy.id) {
            return false;
          }
          if (selectedIds.length > 0) {
            return selectedIds.indexOf(r.id) > -1;
          }
          if (allowedTokens.length === 0) {
            return true;
          }
          const name = (r.displayName || "").toLowerCase();
          const unique = (r.uniqueName || "").toLowerCase();
          return allowedTokens.some(
            (t) => name.indexOf(t) > -1 || unique.indexOf(t) > -1
          );
        }).length;

        if (countedApprovals < minApprovals) {
          attentionReasons.push(`Approvals: ${countedApprovals}/${minApprovals}`);
        }
      }
    }

    if (
      UserPreferencesInstance.requireCommentsResolved &&
      this.comment.totalcomment > this.comment.terminatedComment
    ) {
      const openCount = this.comment.totalcomment - this.comment.terminatedComment;
      attentionReasons.push(`${openCount} unresolved comment(s)`);
    }

    if (attentionReasons.length > 0) {
      return { status: ReleaseReadiness.Attention, reason: attentionReasons.join(" • ") };
    }

    return {
      status: ReleaseReadiness.Ready,
      reason: "Release candidate (policies, approvals, and comments OK)",
    };
  }

  public getAgeDays(): number {
    const created = new Date(this.gitPullRequest.creationDate).getTime();
    return Math.floor((Date.now() - created) / (1000 * 60 * 60 * 24));
  }

  public isPendingMergeTooLong(): boolean {
    return (
      this.gitPullRequest.status === PullRequestStatus.Active &&
      this.getReleaseReadiness().status === ReleaseReadiness.Ready &&
      this.getAgeDays() >= 2
    );
  }

  public async quickApprove(): Promise<void> {
    const gitClient = getClient(GitRestClient);
    const updatedReviewer = await gitClient.createPullRequestReviewer(
      { vote: ReviewerVoteOption.Approved } as IdentityRefWithVote,
      this.gitPullRequest.repository.id,
      this.gitPullRequest.pullRequestId,
      this.currentUser.id
    );

    const reviewers = this.gitPullRequest.reviewers ? [...this.gitPullRequest.reviewers] : [];
    const idx = reviewers.findIndex((r) => r.id === this.currentUser.id);
    if (idx > -1) {
      reviewers[idx] = updatedReviewer;
    } else {
      reviewers.push(updatedReviewer);
    }
    this.gitPullRequest.reviewers = reviewers;
    this.myApprovalStatus = ReviewerVoteOption.Approved;
    this.saveLastVisit();
    this.triggerState();
  }

  public getLastCommitDate(): Date {
    return this.lastCommitDetails === undefined ||
      this.lastCommitDetails.committer === undefined
      ? this.gitPullRequest.creationDate
      : this.lastCommitDetails!.committer.date!;
  }

  public triggerState() {
    this.pullRequestProgressStatus = this.getStatusIndicatorData(
      this.gitPullRequest.reviewers,
      this.isAllPoliciesOk
    );
    this.callbackState(this);
  }

  public isStillLoading() {
    return this.loadingData;
  }

  private callTriggerState() {
    this.loadingData = false;
    this.triggerState();
  }

  public async setupPullRequest() {
    this.initializeData();
    if (this.skipAsync) {
      this.loadingData = false;
      return;
    }
    this.loadingData = true;

    this.readyPromise = Promise.all(this.getAsyncCallList())
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        this.callTriggerState();
      });
    await this.readyPromise;
  }

  private getAsyncCallList(): Promise<any>[] {
    const skipHeavy =
      this.gitPullRequest.status === PullRequestStatus.Abandoned ||
      this.gitPullRequest.isDraft === true;
    let callList = [];

    if (!skipHeavy) {
      callList.push(
        ...[
          this.getPullRequestAdditionalDetailsAsync(),
          this.getPullRequestThreadAsync(),
          this.getPullRequestPolicyAsync(),
        ]
      );
    }

    callList.push(this.getLabels());

    return callList;
  }

  private initializeData() {
    this.baseHostUrl = `${this.baseUrl}${this.projectName}`;
    this.title = `${this.gitPullRequest.pullRequestId} - ${this.gitPullRequest.title}`;
    this.sourceBranch = new BranchDropDownItem(
      this.gitPullRequest.repository.name,
      this.gitPullRequest.sourceRefName
    );
    this.targetBranch = new BranchDropDownItem(
      this.gitPullRequest.repository.name,
      this.gitPullRequest.targetRefName
    );
    this.repositoryHref = `${this.baseHostUrl}/_git/${this.gitPullRequest.repository.name}/`;
    this.pullRequestHref = `${this.baseHostUrl}/_git/${this.gitPullRequest.repository.name}/pullrequest/${this.gitPullRequest.pullRequestId}`;
    this.sourceBranchHref = `${this.baseHostUrl}/_git/${this.gitPullRequest.repository.name}?version=GB${this.sourceBranch.branchName}`;
    this.targetBranchHref = `${this.baseHostUrl}/_git/${this.gitPullRequest.repository.name}?version=GB${this.targetBranch.branchName}`;
    this.requiredReviewers = this.gitPullRequest.reviewers
      ? this.gitPullRequest.reviewers.filter(
          (r) => r.isRequired !== undefined && r.isRequired === true
        )
      : [];
    this.myApprovalStatus = this.getCurrentUserVoteStatus(
      this.gitPullRequest.reviewers
    );
    this.hasFailures = hasPullRequestFailure(this);
    this.loadLastVisit();
    this.pullRequestProgressStatus = this.getStatusIndicatorData(
      this.gitPullRequest.reviewers,
      this.isAllPoliciesOk
    );
  }

  private getCurrentUserVoteStatus(
    reviewers: IdentityRefWithVote[]
  ): ReviewerVoteOption {
    let voteResult = ReviewerVoteOption.NoVote;
    if (reviewers && reviewers.length > 0) {
      const currentUserReviewer = reviewers.filter(
        (r) => r.id === this.currentUser.id
      );

      if (currentUserReviewer.length > 0) {
        voteResult = currentUserReviewer[0].vote as ReviewerVoteOption;
      }
    }

    return voteResult;
  }

  private renderStatusSvg(iconName: string, px: number): JSX.Element {
    const common = {
      width: px,
      height: px,
      viewBox: "0 0 16 16",
      fill: "none",
      xmlns: "http://www.w3.org/2000/svg",
      style: { display: "block" } as React.CSSProperties,
    };

    switch (iconName) {
      case "CheckMark":
        return (
          <svg {...common}>
            <path
              d="M3.2 8.4L6.4 11.6L12.8 4.8"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );
      case "Cancel":
        return (
          <svg {...common}>
            <path
              d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        );
      case "Info":
        return (
          <svg {...common}>
            <circle cx="8" cy="4.5" r="1.1" fill="currentColor" />
            <path
              d="M8 7.2V12"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        );
      case "Clock":
        return (
          <svg {...common}>
            <path
              d="M8 4.2V8.2L10.8 9.8"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );
      case "Sync":
        return (
          <svg {...common}>
            <path
              d="M12.2 6.2A4.5 4.5 0 0 0 4.3 5.3M3.8 9.8A4.5 4.5 0 0 0 11.7 10.7"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
            <path
              d="M12.5 3.6V6.4H9.7M3.5 12.4V9.6H6.3"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );
      case "Comment":
        return (
          <svg {...common}>
            <path
              d="M3.5 4.2H12.5V10.2H7.2L4.5 12.4V10.2H3.5V4.2Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </svg>
        );
      default:
        return (
          <svg {...common}>
            <path
              d="M4.2 11.8L5 8.8L10.8 3L13 5.2L7.2 11L4.2 11.8Z"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
        );
    }
  }

  private makeCircularStatus(
    iconName: string,
    colorClass: string,
    colorHex: string,
    ariaLabel: string
  ) {
    return {
      color: colorHex,
      ariaLabel,
      onRenderIcon: (_className: string, size: StatusSize) => {
        const isLarge = size === StatusSize.l || size === StatusSize.xl;
        const sizeClass = isLarge ? "pr-status-circle-l" : "pr-status-circle-m";
        const svgPx = isLarge ? 14 : 10;
        return (
          <span
            className={`pr-status-circle ${sizeClass} ${colorClass}`}
            aria-label={ariaLabel}
          >
            {this.renderStatusSvg(iconName, svgPx)}
          </span>
        );
      },
    };
  }

  private getStatusIndicatorData(reviewers: IdentityRefWithVote[], isAllPoliciesOk: boolean): IStatusIndicatorData {
    if (this.hasFailures) {
      const label = "Conflict or policy failure";
      return {
        label,
        statusProps: this.makeCircularStatus("Cancel", "pr-status-red", "#d13438", label),
      };
    }

    if (reviewers.some((r) => r.vote === ReviewerVoteOption.Rejected)) {
      const label = "One or more reviewer(s) has rejected";
      return {
        label,
        statusProps: this.makeCircularStatus("Cancel", "pr-status-red", "#d13438", label),
      };
    }

    if (this.isVoteReset()) {
      const label = "Action needed: Vote reset after push — re-review required";
      return {
        label,
        statusProps: this.makeCircularStatus("Sync", "pr-status-amber", "#d97706", label),
      };
    }

    if (this.hasNewCommitsAfterReview()) {
      const label = "Action needed: New commits pushed since your last review";
      return {
        label,
        statusProps: this.makeCircularStatus("Sync", "pr-status-amber", "#d97706", label),
      };
    }

    if (this.comment.authorRepliedToMe) {
      const label = "Action needed: Author replied to your comment";
      return {
        label,
        statusProps: this.makeCircularStatus("Comment", "pr-status-amber", "#d97706", label),
      };
    }

    const readiness = this.getReleaseReadiness();
    if (readiness.status === ReleaseReadiness.Ready) {
      const readyLabel = this.isPendingMergeTooLong()
        ? `Release ready — pending merge (${this.getAgeDays()}d)`
        : "Release ready (policies, approvals & comments OK)";
      return {
        label: readyLabel,
        statusProps: this.makeCircularStatus("CheckMark", "pr-status-green-dark", "#15803d", readyLabel),
      };
    }

    if (this.gitPullRequest.isDraft) {
      return {
        label: "Draft",
        statusProps: this.makeCircularStatus("Edit", "pr-status-gray", "#605e5c", "Draft"),
      };
    }

    if (
      this.comment.waitingAuthorReply ||
      reviewers.some((r) => r.vote === ReviewerVoteOption.WaitingForAuthor)
    ) {
      const label = `Waiting on author — ${readiness.reason}`;
      return {
        label,
        statusProps: this.makeCircularStatus("Clock", "pr-status-purple", "#7c3aed", label),
      };
    }

    if (this.isReviewedByMe()) {
      const label = `Your review is done — waiting on team/policies (${readiness.reason})`;
      return {
        label,
        statusProps: this.makeCircularStatus("CheckMark", "pr-status-green-light", "#4ade80", label),
      };
    }

    const label = `Needs your review — ${readiness.reason}`;
    return {
      label,
      statusProps: this.makeCircularStatus("Info", "pr-status-blue", "#0078d4", label),
    };
  }

  private async getPullRequestAdditionalDetailsAsync() {
    const gitClient: GitRestClient = getClient(GitRestClient);
    let self = this;

    return gitClient
      .getPullRequest(
        self.gitPullRequest.repository.id,
        self.gitPullRequest.pullRequestId
      )
      .then((value) => {
        self.isAutoCompleteSet = value.autoCompleteSetBy !== undefined;

        if (value.lastMergeCommit === undefined) {
          return;
        }

        self.lastCommitDetails = value.lastMergeCommit;
      })
      .catch((error) => {
        console.log(
          `There was an error calling the Pull Request details (method: getPullRequestAdditionalDetailsAsync).`
        );
        console.log(error);
      });
  }

  private async getPullRequestThreadAsync() {
    const gitClient: GitRestClient = getClient(GitRestClient);
    let self = this;

    await gitClient
      .getThreads(
        self.gitPullRequest.repository.id,
        self.gitPullRequest.pullRequestId
      )
      .then((value) => {
        if (value === undefined) {
          return;
        }

        const threads = value.filter((x) => x.status !== undefined && !x.isDeleted);
        const terminatedThread = threads.filter(
          (x) =>
            x.status === CommentThreadStatus.Closed ||
            x.status === CommentThreadStatus.WontFix ||
            x.status === CommentThreadStatus.Fixed
        );
        const lastUpdatedDate = threads.map(x => x.lastUpdatedDate)
          .reduce((x, y) => compare(x, y) > 0 ? x : y); // Get most recent

        self.comment = new PullRequestComment();
        self.comment.totalcomment = threads.length;
        self.comment.terminatedComment = terminatedThread.length;
        self.comment.lastUpdatedDate = lastUpdatedDate;

        const activeThreads = threads.filter(
          (x) => x.status === CommentThreadStatus.Active
        );
        let waitingReply = false;
        let repliedToMe = false;

        activeThreads.forEach((t) => {
          const validComments = (t.comments || []).filter((c) => !c.isDeleted);
          const iCommented = validComments.some(
            (c) => c.author && c.author.id === self.currentUser.id
          );
          if (iCommented && validComments.length > 0) {
            const lastComment = validComments[validComments.length - 1];
            if (lastComment.author && lastComment.author.id === self.currentUser.id) {
              waitingReply = true;
            } else {
              repliedToMe = true;
            }
          }
        });

        self.comment.waitingAuthorReply = waitingReply;
        self.comment.authorRepliedToMe = repliedToMe;

        let latestVoteTime = 0;
        let latestCommentTime = 0;
        value
          .filter((x) => !x.isDeleted)
          .forEach((t) => {
            const props: any = t.properties;
            const votedByMeProp =
              props &&
              props.CodeReviewVotedByIdentity &&
              props.CodeReviewVotedByIdentity.$value === self.currentUser.id;
            const voteComment = (t.comments || []).find(
              (c) =>
                !c.isDeleted &&
                c.author &&
                c.author.id === self.currentUser.id &&
                ((c.content || "").toLowerCase().indexOf("voted") > -1 || votedByMeProp)
            );
            const ts = voteComment?.publishedDate
              ? new Date(voteComment.publishedDate).getTime()
              : votedByMeProp && t.publishedDate
              ? new Date(t.publishedDate).getTime()
              : 0;
            if (ts > latestVoteTime) {
              latestVoteTime = ts;
            }

            if (t.status !== undefined) {
              (t.comments || []).forEach((c) => {
                if (
                  !c.isDeleted &&
                  c.author &&
                  c.author.id === self.currentUser.id &&
                  (c.commentType === undefined || c.commentType === CommentType.Text) &&
                  c.publishedDate
                ) {
                  const cts = new Date(c.publishedDate).getTime();
                  if (cts > latestCommentTime) {
                    latestCommentTime = cts;
                  }
                }
              });
            }
          });
        if (latestVoteTime > 0) {
          self.myLastVoteDate = new Date(latestVoteTime);
        }
        if (latestCommentTime > 0) {
          self.myLastCommentDate = new Date(latestCommentTime);
        }
      })
      .catch((error) => {
        console.log(
          "There was an error calling the Pull Request threads (method: getPullRequestThreadAsync)."
        );
        console.log(error);
      });
  }

  private async getPullRequestWorkItemAsync() {
    const gitClient: GitRestClient = getClient(GitRestClient);
    let self = this;
    let workItemIds : number[] = [];

    await gitClient
      .getPullRequestWorkItemRefs(
        self.gitPullRequest.repository.id,
        self.gitPullRequest.pullRequestId,
        self.projectName
      )
      .then((value) => {
        self.workItemsCount = value !== undefined ? value.length : 0;
        workItemIds = value.map(v => Number(v.id));
      })
      .catch((error) => {
        console.log("There was an error calling the Pull Request work item (method: getPullRequestWorkItemAsync).");
        console.log(error);
      });

      await this.getWorkItemsAsync(workItemIds);
  }

  private async getWorkItemsAsync(workItemIds : number[]) {
    if (workItemIds.length === 0) {
      return;
    }

    const gitClient: WorkItemTrackingRestClient = getClient(WorkItemTrackingRestClient);
    let self = this;

    await gitClient
      .getWorkItems(workItemIds, self.projectName)
      .then((value) => {
        self.workItems = value.sort(m => m.id);
      })
      .catch((error) => {
        console.log("There was an error calling the Work Item (method: getWorkItemsAsync).");
        console.log(error);
      });
  }

  private async getPullRequestPolicyAsync() {
    let self = this;

    ///** Work in Progress :-) */
    // const details = await getPullRequestOverallStatus(
    //   this.baseHostUrl,
    //   DevOps.getHost().name,
    //   this.gitPullRequest.repository.project,
    //   this.gitPullRequest.repository,
    //   this
    // );

    const policies = await getEvaluationsPerPullRequest(
      this.baseHostUrl,
      this.gitPullRequest.repository.project,
      this.gitPullRequest.pullRequestId
    );

    const isPreMergeBlockingPolicy = (p: AzureGitModels.Value): boolean => {
      if (p.configuration.isEnabled !== true || p.configuration.isBlocking !== true) {
        return false;
      }
      const typeName = (p.configuration.type?.displayName || "").toLowerCase();
      // "Require a merge strategy" is only evaluated at PR completion time, not before merge
      if (typeName.indexOf("merge strategy") > -1) {
        return false;
      }
      return true;
    };

    const blockingPolicies = policies.filter(isPreMergeBlockingPolicy);

    self.isAllPoliciesOk =
      blockingPolicies.length === 0 ||
      blockingPolicies.every((i) => i.status === "approved");

    const builtPolicies: PullRequestPolicy[] = [];
    const seenDisplayNames = new Set<string>();

    blockingPolicies.forEach((p) => {
      const pullRequestPolicy = new PullRequestPolicy();
      pullRequestPolicy.id = p.evaluationId;
      pullRequestPolicy.displayName = `${p.configuration.type.displayName}`;
      pullRequestPolicy.isApproved = p.status === "approved";

      switch (p.configuration.type.id) {
        case EvaluationPolicyType.MinimumReviewers: {
          pullRequestPolicy.displayName = `${p.configuration.settings.minimumApproverCount} ${p.configuration.type.displayName}`;
          break;
        }
        case EvaluationPolicyType.Build: {
          pullRequestPolicy.displayName = `${p.configuration.type.displayName} - ${p.context.buildDefinitionName}`;
          break;
        }
        case EvaluationPolicyType.RequiredReviewers: {
          const requiredReviewerName = this.gitPullRequest.reviewers.filter(
            (r) =>
              p.configuration.settings.requiredReviewerIds.findIndex(
                (r2) => r2 === r.id
              ) >= 0
          );
          pullRequestPolicy.displayName = `${
            p.configuration.type.displayName
          } - ${
            requiredReviewerName && requiredReviewerName.length > 0
              ? requiredReviewerName[0].displayName
              : "Not found"
          }`;
          break;
        }
      }

      if (!seenDisplayNames.has(pullRequestPolicy.displayName)) {
        seenDisplayNames.add(pullRequestPolicy.displayName);
        builtPolicies.push(pullRequestPolicy);
      }
    });

    self.policies = builtPolicies;
  }

  private async getLabels() {
    const gitClient: GitRestClient = getClient(GitRestClient);
    let self = this;

    await gitClient
      .getPullRequestLabels(
        self.gitPullRequest.repository.id,
        this.gitPullRequest.pullRequestId
      )
      .then((data) => {
        self.labels = data;
      })
      .catch((error) => {
        console.log(
          "There was an error calling the builds (method: processPolicyBuildAsync)."
        );
        console.log(error);
      });
  }

  public static getModels(
    pullRequestList: GitPullRequest[] | undefined,
    baseUrl: string,
    callbackState: (pullRequestModel: PullRequestModel) => void
  ): PullRequestModel[] {
    const modelList: PullRequestModel[] = [];

    pullRequestList!.forEach((pr) => {
      modelList.push(
        new PullRequestModel(pr, pr.repository.project.name, baseUrl, callbackState)
      );

      return pr;
    });

    return modelList;
  }
}
