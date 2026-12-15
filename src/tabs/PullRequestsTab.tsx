import "./PullRequestTab.scss";

import * as React from "react";

import {
  AZDEVOPS_CLOUD_API_ORGANIZATION,
  AZDEVOPS_API_ORGANIZATION_RESOURCE,
  AZDEVOPS_CLOUD_API_ORGANIZATION_OLD,
  getCommonServiceIdsValue,
  getZeroDataActionTypeValue,
  FILTER_STORE_KEY_NAME,
} from "../models/constants";

import { Spinner, SpinnerSize, SpinnerOrientation } from "azure-devops-ui/Spinner";

// Custom
import * as Data from "./PulRequestsTabData";
import * as PullRequestModel from "../models/PullRequestModel";

// Azure DevOps SDK
import * as DevOps from "azure-devops-extension-sdk";

// Azure DevOps API
import { IProjectPageService, getClient, IHostNavigationService } from "azure-devops-extension-api";
import { GitRestClient } from "azure-devops-extension-api/Git/GitClient";
import { CoreRestClient } from "azure-devops-extension-api/Core/CoreClient";
import {
  IdentityRefWithVote,
  PullRequestStatus,
} from "azure-devops-extension-api/Git/Git";

// Azure DevOps UI
import { ListSelection } from "azure-devops-ui/List";
import { Observer } from "azure-devops-ui/Observer";
import { Dialog } from "azure-devops-ui/Dialog";
import { Filter, FILTER_CHANGE_EVENT } from "azure-devops-ui/Utilities/Filter";
import {
  DropdownMultiSelection,
} from "azure-devops-ui/Utilities/DropdownSelection";
import {
  ObservableArray,
  IReadonlyObservableValue,
} from "azure-devops-ui/Core/Observable";
import { Card } from "azure-devops-ui/Card";
import {
  Table,
  ColumnSorting,
  SortOrder,
  sortItems,
  ITableColumn,
  TableColumnStyle,
} from "azure-devops-ui/Table";
import { ZeroData } from "azure-devops-ui/ZeroData";
import { IdentityRef } from "azure-devops-extension-api/WebApi/WebApi";
import { ObservableValue } from "azure-devops-ui/Core/Observable";
import {
  TeamProjectReference,
  WebApiTagDefinition,
  ProjectInfo
} from "azure-devops-extension-api/Core/Core";
import { FilterBarHub } from "../components/FilterBarHub";
import { hasPullRequestFailure } from "../models/constants";
import { ContentSize } from "azure-devops-ui/Callout";
import { IHeaderCommandBarItem } from "azure-devops-ui/HeaderCommandBar";
import { ShowErrorMessage, UserPreferencesInstance } from "../common";
import {
  StatusColumn,
  TitleColumn,
  DetailsColumn,
  DateColumn,
  ReviewersColumn,
} from "../components/Columns";
import { IListBoxItem } from "azure-devops-ui/ListBox";
import { GitRepositoryModel } from '../models/PullRequestModel';
import { TeamRef } from "./PulRequestsTabData";
import { extensionStorage, reviewMemoryStore } from "../services/ExtensionStorageService";
import { Button } from "azure-devops-ui/Button";
import { Checkbox } from "azure-devops-ui/Checkbox";
import { Tab, TabBar, TabSize } from "azure-devops-ui/Tabs";
import { TextField } from "azure-devops-ui/TextField";
import { Pill, PillSize, PillVariant } from "azure-devops-ui/Pill";
import { Icon } from "azure-devops-ui/Icon";

export interface IPullRequestTabProps {
  prType: PullRequestStatus;
  projects: TeamProjectReference[];
  onCountChange: (count: number) => void;
  showToastMessage: (message: string) => void;
  preferencesVersion?: number;
}

export class PullRequestsTab extends React.Component<
  IPullRequestTabProps,
  Data.IPullRequestsTabState
> {
  private baseUrl: string = "";
  private prRowSelecion = new ListSelection({
    selectOnFocus: true,
    multiSelect: false,
  });
  private isDialogOpen = new ObservableValue<boolean>(false);
  private filter: Filter;
  private selectedProjects = new DropdownMultiSelection();
  private selectedAuthors = new DropdownMultiSelection();
  private selectedTeams = new DropdownMultiSelection();
  private selectedRepos = new DropdownMultiSelection();
  private selectedSourceBranches = new DropdownMultiSelection();
  private selectedTargetBranches = new DropdownMultiSelection();
  private selectedReviewers = new DropdownMultiSelection();
  private selectedMyApprovalStatuses = new DropdownMultiSelection();
  private selectedAlternateStatusPr = new DropdownMultiSelection();
  private selectedTags = new DropdownMultiSelection();
  private pullRequestItemProvider = new ObservableArray<
    | PullRequestModel.PullRequestModel
    | IReadonlyObservableValue<PullRequestModel.PullRequestModel | undefined>
  >();

  private readonly gitClient: GitRestClient;
  private readonly coreClient: CoreRestClient;
  private filterDebounceTimer?: number;
  private autoAppliedAllDraftFilter: boolean = false;

  constructor(props: IPullRequestTabProps) {
    super(props);

    this.selectedProjectChanged = this.selectedProjectChanged.bind(this);

    this.gitClient = getClient(GitRestClient);
    this.coreClient = getClient(CoreRestClient);

    this.state = {
      projects: props.projects,
      pullRequests: [],
      repositories: [],
      createdByList: [],
      teamsList: {},
      sourceBranchList: [],
      targetBranchList: [],
      reviewerList: [],
      tagList: [],
      loading: true,
      errorMessage: "",
      pullRequestCount: 0,
      savedProjects: [],
      sortOrder: UserPreferencesInstance.selectedDefaultSorting === "asc"
        ? SortOrder.ascending
        : SortOrder.descending,
      activeViewPreset: Data.ViewPreset.MyQueue,
      activeCustomTabId: undefined,
      savedFilterTabs: [],
      isAddingTab: false,
      newTabName: "",
      selectedPrIds: [],
      bulkTagName: "",
      bulkBusy: false,
      isBulkMode: false,
      hiddenBuiltInTabs: [],
      groupBy: (UserPreferencesInstance.defaultGroupBy as Data.GroupByOption) || "none",
      showFilterBar: UserPreferencesInstance.showFilterByDefault,
      collapsedGroups: {},
      readyOnly: false,
      tabToDeleteId: undefined,
      isBackgroundRefreshing: false,
    };

    this.filter = new Filter();
  }

  public async componentDidMount() {
    DevOps.init().then(async () => {
      await UserPreferencesInstance.loadAsync();
      await reviewMemoryStore.load();
      const savedTabs = await extensionStorage.getUserValue<Data.ISavedFilterTab[]>(
        "prmh_saved_filter_tabs_v1"
      );
      const hiddenBuiltInTabs = await extensionStorage.getUserValue<Data.ViewPreset[]>(
        "prmh_hidden_builtin_tabs_v1"
      );
      const savedView = await extensionStorage.getUserValue<{
        activeViewPreset?: Data.ViewPreset;
        activeCustomTabId?: string;
        groupBy?: Data.GroupByOption;
      }>("prmh_view_preset_v1");

      this.setState({
        savedFilterTabs: Array.isArray(savedTabs) ? savedTabs : [],
        hiddenBuiltInTabs: Array.isArray(hiddenBuiltInTabs) ? hiddenBuiltInTabs : [],
        activeViewPreset: savedView?.activeViewPreset || Data.ViewPreset.MyQueue,
        activeCustomTabId: savedView?.activeCustomTabId,
        groupBy:
          savedView?.groupBy ||
          (UserPreferencesInstance.defaultGroupBy as Data.GroupByOption) ||
          "none",
        showFilterBar: UserPreferencesInstance.showFilterByDefault,
      });

      this.initializeState();
      this.setupFilter();
      await this.initializePage();
    });
  }

  public componentDidUpdate(prevProps: IPullRequestTabProps) {
    if (prevProps.preferencesVersion !== this.props.preferencesVersion) {
      this.state.pullRequests.forEach((pr) => pr.triggerState());
      this.setState(
        {
          groupBy: (UserPreferencesInstance.defaultGroupBy as Data.GroupByOption) || "none",
          showFilterBar: UserPreferencesInstance.showFilterByDefault,
        },
        () => this.filterPullRequests()
      );
    }
  }

  componentWillUnmount() {
    if (this.filterDebounceTimer) {
      window.clearTimeout(this.filterDebounceTimer);
    }
    this.unloadFilter();
  }

  private scheduleFilterPullRequests = () => {
    if (this.filterDebounceTimer) {
      window.clearTimeout(this.filterDebounceTimer);
    }
    this.filterDebounceTimer = window.setTimeout(() => {
      this.filterPullRequests();
    }, 150);
  };

  private unloadFilter() {
    this.filter.unsubscribe(() => {
      this.filterPullRequests();
    }, FILTER_CHANGE_EVENT);
  }

  private setupFilter() {
    this.filter.subscribe(() => {
      this.filterPullRequests();
    }, FILTER_CHANGE_EVENT);
  }

  private async initializeState() {
    this.setState({
      pullRequests: [],
    });
  }

  private getCurrentFilterNameKey(): string {
    const filterKey = `MY_${FILTER_STORE_KEY_NAME}`;
    return filterKey;
  }

  private async loadSavedFilter(): Promise<void> {
    try {
      const saveFilterKeyName = this.getCurrentFilterNameKey();
      const hashPrefix = `#${saveFilterKeyName}=`;

      const navigationService = await DevOps.getService<IHostNavigationService>(
        getCommonServiceIdsValue("HostNavigationService")
      );
      const hash = await navigationService.getHash();

      let savedFilterState: any;
      if (hash.startsWith(hashPrefix)) {
        const storedSavedFilter = decodeURIComponent(hash.substr(hashPrefix.length));
        if (storedSavedFilter && storedSavedFilter.length > 0) {
          savedFilterState = JSON.parse(storedSavedFilter);
        }
      } else if (this.state.activeViewPreset === Data.ViewPreset.Custom && this.state.activeCustomTabId) {
        const activeTab = this.state.savedFilterTabs.find(
          (t) => t.id === this.state.activeCustomTabId
        );
        if (activeTab) {
          savedFilterState = activeTab.filterState;
        }
      }

      if (savedFilterState) {
        this.filter.setState(savedFilterState);
      }
      this.syncAllTabDraftFilter(this.state.activeViewPreset);
    } catch (error) {
      this.handleError(error);
    }
  }

  private async initializePage() {
    const { savedProjects } = this.state;
    this.setState({
      repositories: [],
      sourceBranchList: [],
      targetBranchList: [],
      pullRequests: [],
    });

    this.getOrganizationBaseUrl()
      .then(async () => {
        await this.loadSavedFilter();

        this.setState({
          savedProjects,
        });

        await this.loadAllProjects();
      })
      .catch((error) => {
        this.handleError(error);
      });
  }

  private async loadTeams(project: string): Promise<void> {
    // get all the teams for a project
    const teams = await this.coreClient.getTeams(project, undefined, undefined, undefined, true);

    // for each team get the members
    // there is no endpoint currently available to retrieve the members as part of the team
    const promises = [];
    for (let k = 0; k < teams.length; k++) {
      const team = teams[k];
      const promise = this.coreClient.getTeamMembersWithExtendedProperties(project, team.id);

      promises.push(promise.then((members) => {
        team.identity.members = members.map(member => ({ identifier: member.identity.id, identityType: "user" }));

        return team;
      }));
    }

    // load members in parallel to make it faster.
    const result = await Promise.all(promises);

    // populate teams
    let allTeams = this.state.teamsList;
    for (let k = 0; k < result.length; k++) {
      const team = result[k];
      const teamMembers = team.identity.members;

      // do not add the team if it has no members
      if (teamMembers.length > 0) {
        allTeams[team.id] = {
          id: team.id,
          name: team.name,
          members: teamMembers.map(tm => tm.identifier)
        };
      }
    }

    // set the teams
    this.setState({
      teamsList: allTeams,
    });
  }

  private async loadAllProjects(isManualRefresh: boolean = false): Promise<void> {
    let { savedProjects } = this.state;

    const currentProjectId = localStorage.getItem(FILTER_STORE_KEY_NAME);
    const savedProjectsFilter = this.filter.getFilterItemValue<string[]>(
      "selectedProjects"
    );

    if (
      savedProjectsFilter !== undefined &&
      savedProjectsFilter.length > 0
    ) {
      savedProjects = savedProjectsFilter;
    }

    if (savedProjects.length === 0) {
      const projectService = await DevOps.getService<IProjectPageService>(
        getCommonServiceIdsValue("ProjectPageService")
      );

      const currentProject =
        currentProjectId && currentProjectId.length > 0
          ? currentProjectId
          : (await projectService.getProject())!.id;

      savedProjects.push(...[currentProject.toString()]);
    }

    const hasExistingRows = isManualRefresh && this.state.pullRequests.length > 0;
    const hasCacheForActive =
      !isManualRefresh &&
      this.props.prType === PullRequestStatus.Active &&
      savedProjects.some((pid) => {
        try {
          return Boolean(localStorage.getItem(`prmh_pr_cache_${pid}`));
        } catch {
          return false;
        }
      });

    if (!hasExistingRows) {
      await new Promise<void>((resolve) => {
        this.setState(
          {
            pullRequests: [],
            repositories: [],
            loading: !hasCacheForActive,
            isBackgroundRefreshing: hasCacheForActive,
          },
          resolve
        );
      });
    } else {
      this.setState({ isBackgroundRefreshing: true });
    }

    await Promise.all(
      savedProjects.map((projectId) => this.loadProject(projectId, isManualRefresh))
    );

    this.setState({ isBackgroundRefreshing: false });
    this.filter.setFilterItemState("selectedProjects", { value: savedProjects });
  }

  private async loadProject(projectId: string, isManualRefresh: boolean = false): Promise<void> {
    try {
      // Load teams and repositories in background without blocking PR list
      this.loadTeams(projectId).catch((err) => console.log(err));
      this.getRepositories(projectId).catch((err) => console.log(err));

      await this.getAllPullRequestsByProject(projectId, isManualRefresh);
    } catch (error) {
      this.handleError(error);
    }
  }

  private handleError(error: any): void {
    console.log(error);
    this.setState({
      loading: false,
      errorMessage: "There was an error during the extension load: " + error,
    });
  }

  private async getRepositories(projectId: string): Promise<GitRepositoryModel[]> {
    const repos = (await this.gitClient.getRepositories(projectId, true) as GitRepositoryModel[]).filter(r => r.isDisabled === undefined || r.isDisabled === false);
    this.setState((prev) => {
      const merged = [
        ...prev.repositories.filter((existing) => !repos.some((r) => r.id === existing.id)),
        ...repos,
      ].sort(Data.sortTagRepoTeamProject);
      return { repositories: merged };
    });

    return repos;
  }

  private async getOrganizationBaseUrl() {
    if (this.baseUrl && this.baseUrl.length > 0) {
      return;
    }

    const hostName = DevOps.getHost().name;
    const baseUrlCacheKey = `prmh_baseurl_${hostName}`;
    try {
      const cached = localStorage.getItem(baseUrlCacheKey);
      if (cached && cached.length > 0) {
        this.baseUrl = cached;
        return;
      }
    } catch {
      // Ignore storage read errors
    }

    const oldOrgUrlFormat = AZDEVOPS_CLOUD_API_ORGANIZATION_OLD.replace(
      "[org]",
      hostName
    );
    const url = new URL(document.referrer);

    if (
      url.origin !== AZDEVOPS_CLOUD_API_ORGANIZATION &&
      url.origin !== oldOrgUrlFormat
    ) {
      if (url.pathname.split("/")[1] === "tfs") {
        const collectionName = url.pathname.split("/")[2];
        this.baseUrl = `${url.origin}/tfs/${collectionName}/`;
      } else {
        const collectionName = url.pathname.split("/")[1];
        this.baseUrl = `${url.origin}/${collectionName}/`;
      }
    } else {
      const baseUrlFormat = `${AZDEVOPS_CLOUD_API_ORGANIZATION}/${AZDEVOPS_API_ORGANIZATION_RESOURCE}/?accountName=${hostName}&api-version=5.0-preview.1`;

      await fetch(baseUrlFormat)
        .then((res) => res.json())
        .then((result) => {
          this.baseUrl = result.locationUrl;
        })
        .catch((error) => {
          this.handleError(
            "Unable to fetch Organization's URL. Details: " + error
          );
        });
    }

    if (this.baseUrl && this.baseUrl.length > 0) {
      try {
        localStorage.setItem(baseUrlCacheKey, this.baseUrl);
      } catch {
        // Ignore storage write errors
      }
    }
  }

  private reloadPullRequestItemProvider(
    newList: PullRequestModel.PullRequestModel[]
  ) {
    this.pullRequestItemProvider.splice(
      0,
      this.pullRequestItemProvider.length,
      ...newList
    );
    this.setState({
      pullRequestCount: newList.length,
    });

    this.props.onCountChange(newList.length);
  }

  private buildPrModels(
    rawPrs: any[],
    onUpdate?: (updatedPr: PullRequestModel.PullRequestModel) => void,
    skipAsync: boolean = false
  ): PullRequestModel.PullRequestModel[] {
    const self = this;
    return rawPrs.map((pr) => {
      const model = new PullRequestModel.PullRequestModel(
        pr,
        pr.repository.project.name,
        this.baseUrl,
        (updatedPr) => {
          let { tagList } = self.state;
          let tagsAdded = false;
          updatedPr.labels
            .filter((t) => !this.hasFilterValue(tagList, t.id))
            .forEach((t) => {
              tagList.push(t);
              tagsAdded = true;
            });

          if (tagsAdded) {
            tagList = tagList.sort(Data.sortTagRepoTeamProject);
            this.setState({ tagList });
          }

          if (onUpdate) {
            onUpdate(updatedPr);
          }
        },
        skipAsync
      );
      if (skipAsync && pr._cachedSummary) {
        const s = pr._cachedSummary;
        model.isAllPoliciesOk = Boolean(s.isAllPoliciesOk);
        model.labels = Array.isArray(s.labels) ? s.labels : [];
        if (s.comment) {
          Object.assign(model.comment, s.comment);
        }
        if (s.myLastVoteDate) {
          model.myLastVoteDate = new Date(s.myLastVoteDate);
        }
        if (s.lastCommitDetails) {
          model.lastCommitDetails = s.lastCommitDetails;
        }
        if (Array.isArray(s.policies)) {
          model.policies = s.policies;
        }
        model.triggerState();
      }
      return model;
    });
  }

  private async getAllPullRequestsByProject(
    projectId: string,
    isManualRefresh: boolean = false
  ) {
    const cacheKey = `prmh_pr_cache_${projectId}`;

    if (!isManualRefresh && this.props.prType === PullRequestStatus.Active) {
      try {
        const cachedRaw = localStorage.getItem(cacheKey);
        if (cachedRaw) {
          const cachedPrs = JSON.parse(cachedRaw);
          if (Array.isArray(cachedPrs) && cachedPrs.length > 0) {
            cachedPrs.forEach((p: any) => {
              if (p && p.creationDate) {
                p.creationDate = new Date(p.creationDate);
              }
              if (p && p.lastMergeSourceCommit && p.lastMergeSourceCommit.committer && p.lastMergeSourceCommit.committer.date) {
                p.lastMergeSourceCommit.committer.date = new Date(p.lastMergeSourceCommit.committer.date);
              }
            });
            const cachedModels = this.buildPrModels(cachedPrs, undefined, true);
            await new Promise<void>((resolve) => {
              this.setState(
                (prev) => ({
                  pullRequests: [
                    ...prev.pullRequests,
                    ...cachedModels,
                  ].sort((a, b) => Data.sortPullRequests(a, b, prev.sortOrder)),
                  loading: false,
                }),
                resolve
              );
            });
            await this.loadLists();
          }
        }
      } catch {
        try {
          localStorage.removeItem(cacheKey);
        } catch {
          // Ignore
        }
      }
    }

    try {
      const criteria = Object.assign({}, Data.pullRequestCriteria);
      criteria.status = this.props.prType;
      const top =
        this.props.prType === PullRequestStatus.Completed ||
        this.props.prType === PullRequestStatus.Abandoned
          ? UserPreferencesInstance.topNumberCompletedAbandoned
          : 200;

      const loadedPullRequests = await this.gitClient.getPullRequestsByProject(
        projectId,
        criteria,
        undefined,
        undefined,
        top
      );

      // Build and hydrate fresh models completely in background BEFORE swapping into state (zero flicker)
      const freshModels =
        loadedPullRequests && loadedPullRequests.length > 0
          ? this.buildPrModels(loadedPullRequests)
          : [];

      if (freshModels.length > 0) {
        await Promise.all(freshModels.map((m) => m.readyPromise));
      }

      if (this.props.prType === PullRequestStatus.Active) {
        try {
          const snapshotToCache = freshModels.map((m) => ({
            ...m.gitPullRequest,
            _cachedSummary: {
              isAllPoliciesOk: m.isAllPoliciesOk,
              labels: m.labels,
              comment: m.comment,
              myLastVoteDate: m.myLastVoteDate,
              lastCommitDetails: m.lastCommitDetails,
              policies: m.policies,
            },
          }));
          localStorage.setItem(cacheKey, JSON.stringify(snapshotToCache));
        } catch {
          // Ignore quota errors
        }
      }

      await new Promise<void>((resolve) => {
        this.setState((prev) => {
          const filteredExisting = prev.pullRequests.filter(
            (p) => p.gitPullRequest.repository.project.id !== projectId
          );
          const merged = [...filteredExisting, ...freshModels].sort((a, b) =>
            Data.sortPullRequests(a, b, prev.sortOrder)
          );
          return { pullRequests: merged };
        }, resolve);
      });
    } catch (error) {
      this.handleError(error);
    } finally {
      await this.loadLists();
    }
  }

  private async loadLists() {
    const { pullRequests } = this.state;

    this.populateFilterBarFields(pullRequests);
    await this.loadSavedFilter();
    this.filterPullRequests();

    if (this.state.loading) {
      this.setState({ loading: false });
    }
  }

  private applyFilterStateToList(
    list: PullRequestModel.PullRequestModel[],
    filterState: any
  ): PullRequestModel.PullRequestModel[] {
    const getVal = <T,>(key: string): T | undefined =>
      filterState && filterState[key] ? (filterState[key].value as T) : undefined;

    const selectedProjectsFilter = getVal<string[]>("selectedProjects");
    const repositoriesFilter = getVal<string[]>("selectedRepos");
    const filterPullRequestTitle = getVal<string>("pullRequestTitle");
    const sourceBranchFilter = getVal<string[]>("selectedSourceBranches");
    const targetBranchFilter = getVal<string[]>("selectedTargetBranches");
    const createdByFilter = getVal<string[]>("selectedAuthors");
    const teamsFilter = getVal<string[]>("selectedTeams");
    const reviewersFilter = getVal<string[]>("selectedReviewers");
    const myApprovalStatusFilter = getVal<string[]>("selectedMyApprovalStatuses");
    const selectedAlternateStatusPrFilter = getVal<string[]>("selectedAlternateStatusPr");
    const selectedTagsFilter = getVal<string[]>("selectedTags");

    let filteredPullRequest = list;

    if (selectedProjectsFilter && selectedProjectsFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        selectedProjectsFilter.some((r) => pr.gitPullRequest.repository.project.id === r)
      );
    }

    if (filterPullRequestTitle && filterPullRequestTitle.length > 0) {
      const term = filterPullRequestTitle.toLocaleLowerCase();
      filteredPullRequest = filteredPullRequest.filter(
        (pr) => pr.title!.toLocaleLowerCase().indexOf(term) > -1
      );
    }

    if (repositoriesFilter && repositoriesFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        repositoriesFilter.some((r) => pr.gitPullRequest.repository.id === r)
      );
    }

    if (sourceBranchFilter && sourceBranchFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        sourceBranchFilter.some((r) => pr.sourceBranch!.displayName === r)
      );
    }

    if (targetBranchFilter && targetBranchFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        targetBranchFilter.some((r) => pr.targetBranch!.displayName === r)
      );
    }

    if (createdByFilter && createdByFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        createdByFilter.some((r) => pr.gitPullRequest.createdBy.id === r)
      );
    }

    if (teamsFilter && teamsFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        teamsFilter.some((r) => {
          const team: TeamRef = JSON.parse(r);
          return team.members.some((m) => pr.gitPullRequest.createdBy.id === m);
        })
      );
    }

    if (reviewersFilter && reviewersFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        reviewersFilter.some((r) =>
          pr.gitPullRequest.reviewers.some((rv) => rv.id === r)
        )
      );
    }

    if (myApprovalStatusFilter && myApprovalStatusFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        myApprovalStatusFilter.some(
          (vote) =>
            pr.myApprovalStatus === (parseInt(vote, 10) as Data.ReviewerVoteOption)
        )
      );
    }

    if (selectedAlternateStatusPrFilter && selectedAlternateStatusPrFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        selectedAlternateStatusPrFilter.some(
          (item) =>
            (pr.gitPullRequest.isDraft === true && item === Data.AlternateStatusPr.IsDraft) ||
            (hasPullRequestFailure(pr) === true && item === Data.AlternateStatusPr.Conflicts) ||
            (pr.isAutoCompleteSet === true && item === Data.AlternateStatusPr.AutoComplete) ||
            (pr.gitPullRequest.isDraft === false && item === Data.AlternateStatusPr.NotIsDraft) ||
            (hasPullRequestFailure(pr) === false && item === Data.AlternateStatusPr.NotConflicts) ||
            (pr.isAutoCompleteSet === false && item === Data.AlternateStatusPr.NotAutoComplete) ||
            (pr.getReleaseReadiness().status === PullRequestModel.ReleaseReadiness.Ready &&
              item === Data.AlternateStatusPr.ReadForCompletion) ||
            (pr.getReleaseReadiness().status !== PullRequestModel.ReleaseReadiness.Ready &&
              item === Data.AlternateStatusPr.NotReadyForCompletion) ||
            (item === Data.AlternateStatusPr.HasNewChanges && pr.hasNewChanges())
        )
      );
    }

    if (selectedTagsFilter && selectedTagsFilter.length > 0) {
      filteredPullRequest = filteredPullRequest.filter((pr) =>
        selectedTagsFilter.some((item) => this.hasFilterValue(pr.labels, item))
      );
    }

    return filteredPullRequest;
  }

  private filterPullRequests() {
    const { pullRequests } = this.state;
    const filterState = this.filter.getState();

    let filteredPullRequest = pullRequests;

    // Apply active view preset (only for Active PRs tab)
    if (this.props.prType === PullRequestStatus.Active) {
      const { activeViewPreset } = this.state;

      if (activeViewPreset === Data.ViewPreset.MyQueue) {
        filteredPullRequest = filteredPullRequest.filter((pr) => pr.needsMyAttention());
      } else if (activeViewPreset === Data.ViewPreset.MyPrs) {
        filteredPullRequest = filteredPullRequest.filter((pr) => pr.isCreatedByMe());
      } else if (activeViewPreset === Data.ViewPreset.ToPublish) {
        filteredPullRequest = filteredPullRequest.filter(
          (pr) =>
            pr.getReleaseReadiness().status ===
            PullRequestModel.ReleaseReadiness.Ready
        );
      }
    }

    filteredPullRequest = this.applyFilterStateToList(filteredPullRequest, filterState);

    const groupMode = this.state.groupBy || "none";
    if (groupMode !== "none") {
      filteredPullRequest = [...filteredPullRequest].sort((a, b) => {
        const keyA =
          groupMode === "repo"
            ? a.gitPullRequest.repository.name.toLowerCase()
            : (a.targetBranch?.branchName || "").toLowerCase();
        const keyB =
          groupMode === "repo"
            ? b.gitPullRequest.repository.name.toLowerCase()
            : (b.targetBranch?.branchName || "").toLowerCase();
        return keyA.localeCompare(keyB);
      });
    }

    this.reloadPullRequestItemProvider(filteredPullRequest);
  }

  private hasFilterValue(
    list: Array<
      | Data.BranchDropDownItem
      | IdentityRef
      | IdentityRefWithVote
      | WebApiTagDefinition
    >,
    value: any
  ): boolean {
    return list.some((item) => {
      if (item.hasOwnProperty("id")) {
        const convertedValue = item as IdentityRef | WebApiTagDefinition;
        return convertedValue.id.localeCompare(value) === 0;
      } else if (item.hasOwnProperty("branchName")) {
        const convertedValue = item as Data.BranchDropDownItem;
        return convertedValue.displayName.localeCompare(value) === 0;
      } else {
        return item === value;
      }
    });
  }

  private populateFilterBarFields = (
    pullRequests: PullRequestModel.PullRequestModel[]
  ) => {
    let {
      sourceBranchList,
      targetBranchList,
      createdByList,
      reviewerList,
    } = this.state;

    sourceBranchList = [];
    targetBranchList = [];
    createdByList = [];
    reviewerList = [];

    pullRequests.forEach((pr) => {
      let found = this.hasFilterValue(
        createdByList,
        pr.gitPullRequest.createdBy.id
      );

      if (found === false) {
        createdByList.push(pr.gitPullRequest.createdBy);
      }

      found = this.hasFilterValue(
        sourceBranchList,
        pr.sourceBranch!.displayName
      );

      if (found === false) {
        sourceBranchList.push(pr.sourceBranch!);
      }

      found = this.hasFilterValue(
        targetBranchList,
        pr.targetBranch!.displayName
      );

      if (found === false) {
        targetBranchList.push(pr.targetBranch!);
      }

      if (
        pr.gitPullRequest.reviewers &&
        pr.gitPullRequest.reviewers.length > 0
      ) {
        pr.gitPullRequest.reviewers.map((r) => {
          found = this.hasFilterValue(reviewerList, r.id);

          if (found === false) {
            reviewerList.push(r);
          }

          return r;
        });
      }

      return pr;
    });

    sourceBranchList = sourceBranchList.sort(Data.sortBranchOrIdentity);
    targetBranchList = targetBranchList.sort(Data.sortBranchOrIdentity);
    createdByList = createdByList.sort(Data.sortBranchOrIdentity);
    reviewerList = reviewerList.sort(Data.sortBranchOrIdentity);

    this.setState({
      sourceBranchList,
      targetBranchList,
      createdByList,
      reviewerList,
    });
  };

  refresh = async () => {
    await this.loadAllProjects(true);
  };

  onHelpDismiss = () => {
    this.isDialogOpen.value = false;
  };

  private syncAllTabDraftFilter = (preset: Data.ViewPreset) => {
    if (this.props.prType !== PullRequestStatus.Active) {
      return;
    }
    const currentStatusFilter =
      this.filter.getFilterItemValue<string[]>("selectedAlternateStatusPr") || [];

    if (preset === Data.ViewPreset.All) {
      if (UserPreferencesInstance.hideDraftsInAll && currentStatusFilter.length === 0) {
        this.autoAppliedAllDraftFilter = true;
        this.filter.setFilterItemState("selectedAlternateStatusPr", {
          value: [Data.AlternateStatusPr.NotIsDraft],
        });
      }
    } else {
      if (
        this.autoAppliedAllDraftFilter &&
        currentStatusFilter.length === 1 &&
        currentStatusFilter[0] === Data.AlternateStatusPr.NotIsDraft
      ) {
        this.filter.resetFilterItemState("selectedAlternateStatusPr");
      }
      this.autoAppliedAllDraftFilter = false;
    }
  };

  private setViewPreset = (preset: Data.ViewPreset) => {
    this.setState({ activeViewPreset: preset, activeCustomTabId: undefined }, () => {
      extensionStorage.setUserValue("prmh_view_preset_v1", {
        activeViewPreset: preset,
      });
      this.syncAllTabDraftFilter(preset);
      this.filterPullRequests();
    });
  };

  private selectCustomTab = (tab: Data.ISavedFilterTab) => {
    this.autoAppliedAllDraftFilter = false;
    this.setState(
      { activeViewPreset: Data.ViewPreset.Custom, activeCustomTabId: tab.id },
      () => {
        extensionStorage.setUserValue("prmh_view_preset_v1", {
          activeViewPreset: Data.ViewPreset.Custom,
          activeCustomTabId: tab.id,
        });
        this.filter.setState(tab.filterState);
        this.filterPullRequests();
      }
    );
  };

  private updateCurrentCustomTab = async () => {
    const { activeCustomTabId, savedFilterTabs } = this.state;
    if (!activeCustomTabId) {
      return;
    }
    const updatedTabs = savedFilterTabs.map((t) =>
      t.id === activeCustomTabId
        ? { ...t, filterState: this.filter.getState() }
        : t
    );
    await extensionStorage.setUserValue("prmh_saved_filter_tabs_v1", updatedTabs);
    const current = updatedTabs.find((t) => t.id === activeCustomTabId);
    this.setState({ savedFilterTabs: updatedTabs, isAddingTab: false, newTabName: "" });
    this.props.showToastMessage(`Updated tab "${current ? current.name : ""}".`);
  };

  private saveNewCustomTab = async () => {
    const name = this.state.newTabName.trim();
    if (!name) {
      return;
    }
    const newTab: Data.ISavedFilterTab = {
      id: `tab_${Date.now()}`,
      name,
      filterState: this.filter.getState(),
    };
    const updatedTabs = [...this.state.savedFilterTabs, newTab];
    await extensionStorage.setUserValue("prmh_saved_filter_tabs_v1", updatedTabs);
    await extensionStorage.setUserValue("prmh_view_preset_v1", {
      activeViewPreset: Data.ViewPreset.Custom,
      activeCustomTabId: newTab.id,
    });
    this.setState({
      savedFilterTabs: updatedTabs,
      activeViewPreset: Data.ViewPreset.Custom,
      activeCustomTabId: newTab.id,
      isAddingTab: false,
      newTabName: "",
    });
    this.props.showToastMessage(`Filter tab "${name}" saved.`);
  };

  private requestDeleteCustomTab = (tabId: string, e: React.SyntheticEvent) => {
    e.stopPropagation();
    this.setState({ tabToDeleteId: tabId });
  };

  private confirmDeleteCustomTab = async () => {
    const tabId = this.state.tabToDeleteId;
    if (!tabId) {
      return;
    }
    const updatedTabs = this.state.savedFilterTabs.filter((t) => t.id !== tabId);
    await extensionStorage.setUserValue("prmh_saved_filter_tabs_v1", updatedTabs);
    const wasActive = this.state.activeCustomTabId === tabId;
    this.setState(
      {
        savedFilterTabs: updatedTabs,
        tabToDeleteId: undefined,
        activeViewPreset: wasActive ? Data.ViewPreset.MyQueue : this.state.activeViewPreset,
        activeCustomTabId: wasActive ? undefined : this.state.activeCustomTabId,
      },
      () => {
        if (wasActive) {
          this.filterPullRequests();
        }
      }
    );
  };

  private toggleSelectPr = (prId: number) => {
    this.setState((prev) => {
      const exists = prev.selectedPrIds.indexOf(prId) > -1;
      const selectedPrIds = exists
        ? prev.selectedPrIds.filter((id) => id !== prId)
        : [...prev.selectedPrIds, prId];
      return { selectedPrIds };
    });
  };

  private getVisiblePullRequests(): PullRequestModel.PullRequestModel[] {
    const items: PullRequestModel.PullRequestModel[] = [];
    for (let i = 0; i < this.pullRequestItemProvider.length; i++) {
      const item = this.pullRequestItemProvider.value[i];
      if (item && "gitPullRequest" in item) {
        items.push(item as PullRequestModel.PullRequestModel);
      }
    }
    return items;
  }

  private selectAllVisible = () => {
    const visibleIds = this.getVisiblePullRequests().map(
      (pr) => pr.gitPullRequest.pullRequestId
    );
    this.setState({ selectedPrIds: visibleIds });
  };

  private selectReadyVisible = () => {
    const readyIds = this.getVisiblePullRequests()
      .filter(
        (pr) =>
          pr.getReleaseReadiness().status ===
          PullRequestModel.ReleaseReadiness.Ready
      )
      .map((pr) => pr.gitPullRequest.pullRequestId);
    this.setState({ selectedPrIds: readyIds });
    this.props.showToastMessage(`Selected ${readyIds.length} merge-ready PR(s).`);
  };

  private selectReadyWithoutRelease = () => {
    const ids = this.getVisiblePullRequests()
      .filter(
        (pr) =>
          pr.getReleaseReadiness().status ===
            PullRequestModel.ReleaseReadiness.Ready &&
          !pr.hasTag("release")
      )
      .map((pr) => pr.gitPullRequest.pullRequestId);
    this.setState({ selectedPrIds: ids });
    this.props.showToastMessage(
      `Selected ${ids.length} ready PR(s) missing "release" tag.`
    );
  };

  private clearSelection = () => {
    this.setState({ selectedPrIds: [] });
  };

  private applyBulkTag = async () => {
    const tagName = this.state.bulkTagName.trim();
    const { selectedPrIds } = this.state;
    if (!tagName || selectedPrIds.length === 0) {
      return;
    }

    this.setState({ bulkBusy: true });
    try {
      const targets = this.state.pullRequests.filter(
        (pr) => selectedPrIds.indexOf(pr.gitPullRequest.pullRequestId) > -1
      );

      let updatedCount = 0;
      await Promise.all(
        targets.map(async (pr) => {
          const alreadyHas = pr.labels.some(
            (l) => l.name.toLowerCase() === tagName.toLowerCase()
          );
          if (alreadyHas) {
            return;
          }
          const created = await this.gitClient.createPullRequestLabel(
            { name: tagName },
            pr.gitPullRequest.repository.id,
            pr.gitPullRequest.pullRequestId
          );
          pr.labels = [...pr.labels, created];
          updatedCount++;
        })
      );

      this.setState({ bulkBusy: false, bulkTagName: "" }, () => {
        this.filterPullRequests();
        this.props.showToastMessage(
          `Tag "${tagName}" applied to ${updatedCount} PR(s).`
        );
      });
    } catch (error) {
      this.setState({ bulkBusy: false });
      this.handleError(error);
    }
  };

  private removeBulkTag = async () => {
    const tagName = this.state.bulkTagName.trim();
    const { selectedPrIds } = this.state;
    if (!tagName || selectedPrIds.length === 0) {
      return;
    }

    this.setState({ bulkBusy: true });
    try {
      const targets = this.state.pullRequests.filter(
        (pr) => selectedPrIds.indexOf(pr.gitPullRequest.pullRequestId) > -1
      );

      let removedCount = 0;
      await Promise.all(
        targets.map(async (pr) => {
          const match = pr.labels.find(
            (l) => l.name.toLowerCase() === tagName.toLowerCase()
          );
          if (!match) {
            return;
          }
          await this.gitClient.deletePullRequestLabels(
            pr.gitPullRequest.repository.id,
            pr.gitPullRequest.pullRequestId,
            match.name
          );
          pr.labels = pr.labels.filter(
            (l) => l.name.toLowerCase() !== tagName.toLowerCase()
          );
          removedCount++;
        })
      );

      this.setState({ bulkBusy: false, bulkTagName: "" }, () => {
        this.filterPullRequests();
        this.props.showToastMessage(
          `Tag "${tagName}" removed from ${removedCount} PR(s).`
        );
      });
    } catch (error) {
      this.setState({ bulkBusy: false });
      this.handleError(error);
    }
  };

  private copyReleaseList = async () => {
    const visible = this.getVisiblePullRequests();
    const { selectedPrIds } = this.state;
    const targets =
      selectedPrIds.length > 0
        ? visible.filter(
            (pr) => selectedPrIds.indexOf(pr.gitPullRequest.pullRequestId) > -1
          )
        : visible.filter(
            (pr) =>
              pr.getReleaseReadiness().status ===
              PullRequestModel.ReleaseReadiness.Ready
          );

    if (targets.length === 0) {
      this.props.showToastMessage("No ready or selected PRs to copy.");
      return;
    }

    const lines = targets.map((pr) => {
      const id = pr.gitPullRequest.pullRequestId;
      const repo = pr.gitPullRequest.repository.name;
      const target = pr.targetBranch ? pr.targetBranch.branchName : "";
      const title = pr.gitPullRequest.title;
      const author = pr.gitPullRequest.createdBy.displayName;
      return `- PR #${id} (${repo} -> ${target}): ${title} (${author})`;
    });

    const text = lines.join("\n");
    let copied = false;

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.left = "-9999px";
        textarea.style.top = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        copied = document.execCommand("copy");
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      this.props.showToastMessage(`Copied ${targets.length} PR(s) to clipboard.`);
    } else {
      this.props.showToastMessage("Unable to access clipboard.");
    }
  };

  private hideBuiltInTab = async (preset: Data.ViewPreset, e: React.SyntheticEvent) => {
    e.stopPropagation();
    const updated = [...this.state.hiddenBuiltInTabs, preset];
    await extensionStorage.setUserValue("prmh_hidden_builtin_tabs_v1", updated);
    const wasActive = this.state.activeViewPreset === preset;
    let nextPreset = this.state.activeViewPreset;
    let nextCustomId = this.state.activeCustomTabId;

    if (wasActive) {
      const remainingBuiltIn = [
        Data.ViewPreset.MyQueue,
        Data.ViewPreset.MyPrs,
        Data.ViewPreset.ToPublish,
        Data.ViewPreset.All,
      ].filter((p) => updated.indexOf(p) === -1);

      if (remainingBuiltIn.length > 0) {
        nextPreset = remainingBuiltIn[0];
        nextCustomId = undefined;
      } else if (this.state.savedFilterTabs.length > 0) {
        nextPreset = Data.ViewPreset.Custom;
        nextCustomId = this.state.savedFilterTabs[0].id;
      }
    }

    this.setState(
      {
        hiddenBuiltInTabs: updated,
        activeViewPreset: nextPreset,
        activeCustomTabId: nextCustomId,
      },
      () => {
        if (wasActive) {
          if (nextPreset === Data.ViewPreset.Custom && nextCustomId) {
            const tab = this.state.savedFilterTabs.find((t) => t.id === nextCustomId);
            if (tab) {
              this.filter.setState(tab.filterState);
            }
          }
          this.filterPullRequests();
        }
      }
    );
  };

  private restoreBuiltInTabs = async () => {
    await extensionStorage.setUserValue("prmh_hidden_builtin_tabs_v1", []);
    this.setState({ hiddenBuiltInTabs: [] });
  };

  private approveBulkPrs = async () => {
    const { selectedPrIds } = this.state;
    if (selectedPrIds.length === 0) {
      return;
    }

    this.setState({ bulkBusy: true });
    try {
      const targets = this.state.pullRequests.filter(
        (pr) =>
          selectedPrIds.indexOf(pr.gitPullRequest.pullRequestId) > -1 &&
          !pr.isCreatedByMe() &&
          !pr.gitPullRequest.isDraft
      );

      await Promise.all(targets.map((pr) => pr.quickApprove()));
      this.setState({ bulkBusy: false }, () => {
        this.filterPullRequests();
        this.props.showToastMessage(`Approved ${targets.length} PR(s).`);
      });
    } catch (error) {
      this.setState({ bulkBusy: false });
      this.handleError(error);
    }
  };

  private setGroupBy = (groupBy: Data.GroupByOption) => {
    this.setState({ groupBy }, () => {
      extensionStorage.setUserValue("prmh_view_preset_v1", {
        activeViewPreset: this.state.activeViewPreset,
        activeCustomTabId: this.state.activeCustomTabId,
        groupBy,
      });
      this.filterPullRequests();
    });
  };

  private toggleBulkMode = () => {
    this.setState((prev) => ({
      isBulkMode: !prev.isBulkMode,
      selectedPrIds: prev.isBulkMode ? [] : prev.selectedPrIds,
    }));
  };

  private getActiveFilterCount(): number {
    const state = this.filter.getState() as Record<string, { value?: any }>;
    if (!state) {
      return 0;
    }
    return Object.keys(state).filter((key) => {
      const val = state[key]?.value;
      if (Array.isArray(val)) {
        return val.length > 0;
      }
      return typeof val === "string" ? val.trim().length > 0 : Boolean(val);
    }).length;
  }

  private applyQuickReleaseTag = async () => {
    this.setState({ bulkTagName: "release" }, () => {
      this.applyBulkTag();
    });
  };

  public render(): JSX.Element {
    const {
      pullRequests,
      projects,
      repositories,
      createdByList,
      teamsList,
      sourceBranchList,
      targetBranchList,
      reviewerList,
      loading,
      errorMessage,
      tagList,
      activeViewPreset,
      activeCustomTabId,
      savedFilterTabs,
      isAddingTab,
      newTabName,
      selectedPrIds,
      bulkTagName,
      bulkBusy,
      isBulkMode,
      hiddenBuiltInTabs,
      showFilterBar,
      groupBy,
      isBackgroundRefreshing,
    } = this.state;

    if (loading === true) {
      return (
        <div className="absolute-fill flex-column flex-grow flex-center justify-center">
          <Spinner size={SpinnerSize.large} label="loading..." />
        </div>
      );
    }

    const myQueueCount = pullRequests.filter((pr) => pr.needsMyAttention()).length;
    const myPrsCount = pullRequests.filter((pr) => pr.isCreatedByMe()).length;
    const allCount = pullRequests.length;
    const readyCount = pullRequests.filter(
      (pr) =>
        pr.getReleaseReadiness().status ===
        PullRequestModel.ReleaseReadiness.Ready
    ).length;

    const builtInTabs: Array<{ preset: Data.ViewPreset; label: string; badgeCount: number }> = [
      { preset: Data.ViewPreset.MyQueue, label: "To Review", badgeCount: myQueueCount },
      { preset: Data.ViewPreset.MyPrs, label: "My PRs", badgeCount: myPrsCount },
      { preset: Data.ViewPreset.ToPublish, label: "To Publish", badgeCount: readyCount },
      { preset: Data.ViewPreset.All, label: "All", badgeCount: allCount },
    ].filter((item) => hiddenBuiltInTabs.indexOf(item.preset) === -1);

    const activeFilterCount = this.getActiveFilterCount();

    const selectedTabId =
      activeViewPreset === Data.ViewPreset.Custom && activeCustomTabId
        ? activeCustomTabId
        : activeViewPreset;

    return (
      <div className="flex-column">
        <div className="pr-view-tabs-row">
          {this.props.prType === PullRequestStatus.Active ? (
            <TabBar
              selectedTabId={selectedTabId}
              tabSize={TabSize.Compact}
              onSelectedTabChanged={(newTabId: string) => {
                const custom = savedFilterTabs.find((t) => t.id === newTabId);
                if (custom) {
                  this.selectCustomTab(custom);
                } else {
                  this.setViewPreset(newTabId as Data.ViewPreset);
                }
              }}
            >
              {builtInTabs.map((item) => (
                <Tab
                  key={item.preset}
                  id={item.preset}
                  name={item.label}
                  badgeCount={item.badgeCount}
                />
              ))}
              {savedFilterTabs.map((tab) => {
                const count = this.applyFilterStateToList(pullRequests, tab.filterState).length;
                return (
                  <Tab
                    key={tab.id}
                    id={tab.id}
                    name={tab.name}
                    badgeCount={count}
                  />
                );
              })}
            </TabBar>
          ) : (
            <span />
          )}

          <div className="pr-view-tabs-actions">
            {isBackgroundRefreshing ? (
              <Spinner
                size={SpinnerSize.xSmall}
                orientation={SpinnerOrientation.row}
                label="Updating..."
              />
            ) : null}

            <Button
              subtle={true}
              iconProps={{ iconName: "Refresh" }}
              text="Refresh"
              tooltipProps={{ text: "Refresh pull requests" }}
              disabled={isBackgroundRefreshing}
              onClick={() => this.refresh()}
            />

            <span className="pr-actions-divider" />

            {this.props.prType === PullRequestStatus.Active ? (
              activeViewPreset === Data.ViewPreset.Custom && activeCustomTabId ? (
                <Button
                  subtle={true}
                  iconProps={{ iconName: "Delete" }}
                  tooltipProps={{ text: "Delete current saved tab" }}
                  onClick={(e) => this.requestDeleteCustomTab(activeCustomTabId, e)}
                />
              ) : activeViewPreset !== Data.ViewPreset.Custom ? (
                <Button
                  subtle={true}
                  iconProps={{ iconName: "Hide" }}
                  tooltipProps={{ text: "Hide current built-in tab" }}
                  onClick={(e) => this.hideBuiltInTab(activeViewPreset, e)}
                />
              ) : null
            ) : null}

            <Button
              subtle={groupBy !== "repo"}
              primary={groupBy === "repo"}
              iconProps={{ iconName: "RowsGroup" }}
              text="Group by Repo"
              tooltipProps={{ text: "Group pull requests by repository" }}
              onClick={() => this.setGroupBy(groupBy === "repo" ? "none" : "repo")}
            />

            <Button
              subtle={activeFilterCount === 0}
              primary={activeFilterCount > 0}
              iconProps={{ iconName: "Filter" }}
              text={activeFilterCount > 0 ? `Filter (${activeFilterCount})` : undefined}
              tooltipProps={{ text: showFilterBar ? "Hide Filters" : "Show Filters" }}
              onClick={() => this.setState((prev) => ({ showFilterBar: !prev.showFilterBar }))}
            />

            {this.props.prType === PullRequestStatus.Active ? (
              isBulkMode ? (
                <Button
                  className="pr-bulk-toggle-btn"
                  danger={true}
                  iconProps={{ iconName: "Cancel" }}
                  text="Exit Bulk"
                  onClick={this.toggleBulkMode}
                />
              ) : (
                <Button
                  className="pr-bulk-toggle-btn"
                  subtle={true}
                  iconProps={{ iconName: "Tag" }}
                  text="Bulk Tags"
                  onClick={this.toggleBulkMode}
                />
              )
            ) : null}
          </div>
        </div>

        {showFilterBar ? (
          <div className="pr-filter-row">
            <div className="pr-filter-bar-wrap">
              <FilterBarHub
                filterPullRequests={() => {
                  this.filter.reset();
                  this.filterPullRequests();
                  this.props.showToastMessage(`Filters cleared.`);
                }}
                pullRequests={pullRequests}
                filter={this.filter}
                selectedProjectChanged={this.selectedProjectChanged}
                selectedProject={this.selectedProjects}
                projects={projects}
                repositories={repositories}
                selectedRepos={this.selectedRepos}
                sourceBranchList={sourceBranchList}
                selectedSourceBranches={this.selectedSourceBranches}
                targetBranchList={targetBranchList}
                selectedTargetBranches={this.selectedTargetBranches}
                createdByList={createdByList}
                selectedAuthors={this.selectedAuthors}
                teamsList={teamsList}
                selectedTeams={this.selectedTeams}
                reviewerList={reviewerList}
                selectedReviewers={this.selectedReviewers}
                selectedMyApprovalStatuses={this.selectedMyApprovalStatuses}
                selectedAlternateStatusPr={this.selectedAlternateStatusPr}
                tagList={tagList}
                selectedTags={this.selectedTags}
              />
            </div>

            {this.props.prType === PullRequestStatus.Active ? (
              <div className="pr-filter-save-actions">
                {isAddingTab ? (
                  <div className="pr-new-tab-form">
                    {activeViewPreset === Data.ViewPreset.Custom && activeCustomTabId ? (
                      <Button
                        primary={true}
                        text="Update Current"
                        onClick={this.updateCurrentCustomTab}
                      />
                    ) : null}
                    <TextField
                      value={newTabName}
                      placeholder="New tab name..."
                      onChange={(_e, val) => this.setState({ newTabName: val })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          this.saveNewCustomTab();
                        } else if (e.key === "Escape") {
                          this.setState({ isAddingTab: false, newTabName: "" });
                        }
                      }}
                    />
                    <Button
                      primary={activeViewPreset !== Data.ViewPreset.Custom}
                      text="Save New"
                      onClick={this.saveNewCustomTab}
                    />
                    <Button
                      text="Cancel"
                      onClick={() => this.setState({ isAddingTab: false, newTabName: "" })}
                    />
                  </div>
                ) : (
                  <Button
                    subtle={true}
                    iconProps={{ iconName: "Save" }}
                    text="Save"
                    tooltipProps={{
                      text: "Save current filters as a custom tab (or update active tab)",
                    }}
                    onClick={() => this.setState({ isAddingTab: true })}
                  />
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {errorMessage.length > 0 ? (
          <ShowErrorMessage
            errorMessage={errorMessage}
            onDismiss={this.resetErrorMessage}
          />
        ) : null}

        {this.props.prType === PullRequestStatus.Active && isBulkMode ? (
          <div className="pr-bulk-bar">
            <div className="pr-bulk-group">
              <strong>{selectedPrIds.length} selected</strong>
              <Button
                subtle={true}
                text="Select Visible"
                onClick={this.selectAllVisible}
              />
              <Button
                subtle={true}
                text="Select Ready"
                tooltipProps={{ text: "Select all visible PRs ready to merge" }}
                onClick={this.selectReadyVisible}
              />
              <Button
                subtle={true}
                text='Select No "release"'
                tooltipProps={{ text: 'Select ready PRs that do not have the "release" tag yet' }}
                onClick={this.selectReadyWithoutRelease}
              />
              {selectedPrIds.length > 0 ? (
                <Button
                  subtle={true}
                  text="Clear"
                  onClick={this.clearSelection}
                />
              ) : null}
            </div>
            <div className="pr-bulk-group">
              <TextField
                value={bulkTagName}
                placeholder="Tag name (e.g. release)"
                disabled={bulkBusy}
                onChange={(_e, val) => this.setState({ bulkTagName: val })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && bulkTagName.trim()) {
                    const q = bulkTagName.trim().toLowerCase();
                    const exact = tagList.find((t) => t.name.toLowerCase() === q);
                    const firstMatch = tagList.find(
                      (t) => t.name.toLowerCase().indexOf(q) > -1
                    );
                    if (!exact && firstMatch) {
                      this.setState({ bulkTagName: firstMatch.name });
                    } else {
                      this.applyBulkTag();
                    }
                  }
                }}
              />
              <Button
                primary={true}
                text="Add Release"
                disabled={bulkBusy || selectedPrIds.length === 0}
                tooltipProps={{ text: 'Apply "release" tag to selected PRs' }}
                onClick={this.applyQuickReleaseTag}
              />
              <Button
                text={bulkBusy ? "Applying..." : "Apply Tag"}
                disabled={bulkBusy || selectedPrIds.length === 0 || !bulkTagName.trim()}
                onClick={this.applyBulkTag}
              />
              <Button
                text="Remove Tag"
                disabled={bulkBusy || selectedPrIds.length === 0 || !bulkTagName.trim()}
                onClick={this.removeBulkTag}
              />
              <Button
                text="Approve Selected"
                disabled={bulkBusy || selectedPrIds.length === 0}
                onClick={this.approveBulkPrs}
              />
              <Button
                subtle={true}
                iconProps={{ iconName: "Copy" }}
                text={
                  selectedPrIds.length > 0
                    ? `Copy Selected (${selectedPrIds.length})`
                    : "Copy Ready List"
                }
                onClick={this.copyReleaseList}
              />
            </div>
            {tagList.length > 0 ? (
              <div className="pr-bulk-tag-suggestions">
                <span>Quick tags:</span>
                {tagList
                  .filter(
                    (t) =>
                      !bulkTagName.trim() ||
                      t.name
                        .toLowerCase()
                        .indexOf(bulkTagName.trim().toLowerCase()) > -1
                  )
                  .slice(0, 12)
                  .map((t) => (
                    <Pill
                      key={t.id}
                      className="pr-bulk-tag-chip"
                      variant={PillVariant.outlined}
                      size={PillSize.compact}
                      onClick={() => this.setState({ bulkTagName: t.name })}
                    >
                      {t.name}
                    </Pill>
                  ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="margin-top-4">
          {this.getRenderContent()}
        </div>
      </div>
    );
  }

  resetErrorMessage() {
    this.setState({
      errorMessage: "",
    });
  }

  async selectedProjectChanged(
    _event: React.SyntheticEvent<HTMLElement, Event>,
    item: IListBoxItem<TeamProjectReference | ProjectInfo>
  ) {
    let { savedProjects } = this.state;
    const foundIndex = savedProjects.findIndex((p) => p === item.id);

    if (foundIndex < 0) {
      savedProjects.push(item.id);

      this.setState({
        savedProjects,
      });

      await this.loadProject(item.id);
    }
  }

  private toggleGroupCollapse = (groupName: string) => {
    this.setState((prev) => ({
      collapsedGroups: {
        ...prev.collapsedGroups,
        [groupName]: !prev.collapsedGroups[groupName],
      },
    }));
  };

  getRenderContent() {
    const { pullRequestCount, pullRequests, isBulkMode, groupBy, collapsedGroups } = this.state;
    const activeColumns = isBulkMode ? this.columns : this.columns.slice(1);
    const activeSortFunctions = isBulkMode
      ? this.sortFunctions
      : this.sortFunctions.slice(1);

    // Create the sorting behavior (delegate that is called when a column is sorted).
    const sortingBehavior = new ColumnSorting<
      PullRequestModel.PullRequestModel
    >((columnIndex: number, proposedSortOrder: SortOrder) => {
      this.pullRequestItemProvider.splice(
        0,
        this.pullRequestItemProvider.length,
        ...sortItems<PullRequestModel.PullRequestModel>(
          columnIndex,
          proposedSortOrder,
          activeSortFunctions,
          activeColumns,
          pullRequests
        )
      );
      this.setState({ sortOrder: proposedSortOrder });
    });

    if (
      pullRequestCount === 0 &&
      !this.state.isBackgroundRefreshing &&
      pullRequests.filter((pr) => pr.isStillLoading() === true).length === 0
    ) {
      const isMyQueue =
        this.props.prType === PullRequestStatus.Active &&
        this.state.activeViewPreset === Data.ViewPreset.MyQueue;
      const isToPublish =
        this.props.prType === PullRequestStatus.Active &&
        this.state.activeViewPreset === Data.ViewPreset.ToPublish;

      return (
        <ZeroData
          primaryText={
            isMyQueue
              ? "All caught up!"
              : isToPublish
              ? "No PRs ready to publish"
              : "No Pull Requests found"
          }
          secondaryText={
            <span>
              {isMyQueue
                ? "No pull requests waiting for your review."
                : isToPublish
                ? "PRs appear here once policies, approvals, and comments meet your rules."
                : "Adjust your filters or refresh to check for new pull requests."}
            </span>
          }
          imageAltText="No PRs!"
          imagePath={require("../images/emptyPRList.png")}
          actionText={isMyQueue || isToPublish ? "View All Active PRs" : "Refresh"}
          actionType={getZeroDataActionTypeValue("ctaButton")}
          onActionClick={
            isMyQueue || isToPublish
              ? () => this.setViewPreset(Data.ViewPreset.All)
              : this.refresh
          }
        />
      );
    } else {
      const visiblePrs = this.getVisiblePullRequests();
      const groupedEntries: Array<[string, PullRequestModel.PullRequestModel[]]> = [];

      if (groupBy !== "none") {
        const groupMap = new Map<string, PullRequestModel.PullRequestModel[]>();
        visiblePrs.forEach((pr) => {
          const key =
            groupBy === "repo"
              ? pr.gitPullRequest.repository.name
              : pr.targetBranch?.branchName || "unknown";
          const existing = groupMap.get(key);
          if (existing) {
            existing.push(pr);
          } else {
            groupMap.set(key, [pr]);
          }
        });
        Array.from(groupMap.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .forEach((entry) => groupedEntries.push(entry));
      }

      return (
        <Card
          key={this.props.prType}
          className="flex-grow bolt-table-card"
          contentProps={{ contentPadding: false }}
          headerCommandBarItems={this.listHeaderColumns}
        >
          {groupBy !== "none" ? (
            <div className="pr-group-list">
              {groupedEntries.map(([groupName, items], idx) => {
                const isCollapsed = Boolean(collapsedGroups[groupName]);
                return (
                  <div key={groupName} className="pr-group-section">
                    <div
                      className="pr-group-header"
                      onClick={() => this.toggleGroupCollapse(groupName)}
                    >
                      <Icon
                        iconName={isCollapsed ? "ChevronRight" : "ChevronDown"}
                      />
                      <Icon
                        iconName={groupBy === "repo" ? "GitLogo" : "BranchMerge"}
                      />
                      <span>{groupName}</span>
                      <span className="pr-group-count">{items.length}</span>
                    </div>
                    {!isCollapsed ? (
                      <Table<PullRequestModel.PullRequestModel>
                        key={`${groupName}-${isBulkMode ? "bulk" : "view"}`}
                        columns={activeColumns}
                        itemProvider={new ObservableArray(items)}
                        showHeader={idx === 0}
                        showLines={true}
                        selection={this.prRowSelecion}
                        singleClickActivation={true}
                        role="table"
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <React.Fragment>
              <Table<PullRequestModel.PullRequestModel>
                key={`${this.props.prType}-${isBulkMode ? "bulk" : "view"}`}
                behaviors={[sortingBehavior]}
                columns={activeColumns}
                itemProvider={this.pullRequestItemProvider}
                showLines={true}
                selection={this.prRowSelecion}
                singleClickActivation={true}
                role="table"
              />
            </React.Fragment>
          )}

          {this.state.tabToDeleteId ? (
            <Dialog
              titleProps={{ text: "Delete Saved Tab" }}
              contentSize={ContentSize.Small}
              footerButtonProps={[
                {
                  text: "Cancel",
                  onClick: () => this.setState({ tabToDeleteId: undefined }),
                },
                {
                  text: "Delete",
                  danger: true,
                  onClick: this.confirmDeleteCustomTab,
                },
              ]}
              onDismiss={() => this.setState({ tabToDeleteId: undefined })}
            >
              {`Are you sure you want to delete the saved tab "${
                (
                  this.state.savedFilterTabs.find(
                    (t) => t.id === this.state.tabToDeleteId
                  ) || { name: "" }
                ).name
              }"?`}
            </Dialog>
          ) : null}

          <Observer isDialogOpen={this.isDialogOpen}>
            {(props: { isDialogOpen: boolean }) => {
              return props.isDialogOpen ? (
                <Dialog
                  titleProps={{ text: "Help!" }}
                  contentSize={ContentSize.Auto}
                  footerButtonProps={[
                    {
                      text: "Close",
                      onClick: this.onHelpDismiss,
                    },
                  ]}
                  onDismiss={this.onHelpDismiss}
                >
                  <strong>Statuses legend:</strong>
                  <div className="flex-column" style={{ minWidth: "260px" }}>
                    <div className="flex-row body-m secondary-text margin-top-8">
                      <div className="flex-column" style={{ width: "36px" }}>
                        <span className="pr-status-circle pr-status-circle-m pr-status-blue flex-self-center">
                          <Icon iconName="Info" />
                        </span>
                      </div>
                      <div className="flex-column">
                        &nbsp;Needs your review (first evaluation).
                      </div>
                    </div>
                    <div className="flex-row body-m secondary-text margin-top-8">
                      <div className="flex-column" style={{ width: "36px" }}>
                        <span className="pr-status-circle pr-status-circle-m pr-status-amber flex-self-center">
                          <Icon iconName="Sync" />
                        </span>
                      </div>
                      <div className="flex-column">
                        &nbsp;Re-review needed: vote reset or new commits after your review.
                      </div>
                    </div>
                    <div className="flex-row body-m secondary-text margin-top-8">
                      <div className="flex-column" style={{ width: "36px" }}>
                        <span className="pr-status-circle pr-status-circle-m pr-status-amber flex-self-center">
                          <Icon iconName="Comment" />
                        </span>
                      </div>
                      <div className="flex-column">
                        &nbsp;Action needed: author replied to your comment.
                      </div>
                    </div>
                    <div className="flex-row body-m secondary-text margin-top-8">
                      <div className="flex-column" style={{ width: "36px" }}>
                        <span className="pr-status-circle pr-status-circle-m pr-status-purple flex-self-center">
                          <Icon iconName="Clock" />
                        </span>
                      </div>
                      <div className="flex-column">
                        &nbsp;Waiting on author (open comment reply or Waiting for Author vote).
                      </div>
                    </div>
                    <div className="flex-row body-m secondary-text margin-top-8">
                      <div className="flex-column" style={{ width: "36px" }}>
                        <span className="pr-status-circle pr-status-circle-m pr-status-green-light flex-self-center">
                          <Icon iconName="CheckMark" />
                        </span>
                      </div>
                      <div className="flex-column">
                        &nbsp;Light Green: your review is done — waiting on other reviewers or policies.
                      </div>
                    </div>
                    <div className="flex-row body-m secondary-text margin-top-8">
                      <div className="flex-column" style={{ width: "36px" }}>
                        <span className="pr-status-circle pr-status-circle-m pr-status-green-dark flex-self-center">
                          <Icon iconName="CheckMark" />
                        </span>
                      </div>
                      <div className="flex-column">
                        &nbsp;Dark Green: release ready (policies, required approvals, and comments all OK).
                      </div>
                    </div>
                    <div className="flex-row body-m secondary-text margin-top-8">
                      <div className="flex-column" style={{ width: "36px" }}>
                        <span className="pr-status-circle pr-status-circle-m pr-status-red flex-self-center">
                          <Icon iconName="Cancel" />
                        </span>
                      </div>
                      <div className="flex-column">
                        &nbsp;Blocked: merge conflict, policy failure, or rejected by reviewer.
                      </div>
                    </div>
                    <div className="flex-row body-m secondary-text margin-top-8">
                      <div className="flex-column" style={{ width: "36px" }}>
                        <span className="pr-status-circle pr-status-circle-m pr-status-gray flex-self-center">
                          <Icon iconName="Edit" />
                        </span>
                      </div>
                      <div className="flex-column">
                        &nbsp;Draft pull request.
                      </div>
                    </div>
                  </div>
                </Dialog>
              ) : null;
            }}
          </Observer>
        </Card>
      );
    }
  }

  sortFunctions = [
    null, // Select column
    (a: PullRequestModel.PullRequestModel, b: PullRequestModel.PullRequestModel) =>
      a.getStatusPriority() - b.getStatusPriority(), // Status column
    null, // Title column
    null, // Details column
    // Sort on When column
    Data.comparePullRequestAge,
    null, // Reviewers column
  ];

  columns: ITableColumn<PullRequestModel.PullRequestModel>[] = [
    {
      id: "select",
      name: "",
      readonly: true,
      width: 36,
      minWidth: 36,
      renderCell: (
        _rowIndex: number,
        columnIndex: number,
        tableColumn: ITableColumn<PullRequestModel.PullRequestModel>,
        tableItem: PullRequestModel.PullRequestModel
      ) => {
        const prId = tableItem.gitPullRequest.pullRequestId;
        const checked = this.state.selectedPrIds.indexOf(prId) > -1;
        return (
          <td
            key={`col-select-${columnIndex}`}
            className="bolt-table-cell flex-row flex-center justify-center"
            style={{ width: tableColumn.width as number }}
            onClick={(e) => e.stopPropagation()}
          >
            <Checkbox
              checked={checked}
              onChange={() => this.toggleSelectPr(prId)}
            />
          </td>
        );
      },
    },
    {
      id: "status",
      name: "",
      renderCell: StatusColumn,
      readonly: true,
      width: -4,
      minWidth: -4,
      columnStyle: TableColumnStyle.Primary,
      sortProps: {
        ariaLabelAscending: "Sorted by action priority",
        ariaLabelDescending: "Sorted reverse priority",
      },
    },
    {
      id: "title",
      name: "Pull Request",
      renderCell: TitleColumn,
      readonly: true,
      width: -46,
    },
    {
      className: "pipelines-two-line-cell",
      id: "details",
      name: "Details",
      renderCell: DetailsColumn,
      width: -20,
    },
    {
      id: "time",
      name: "When",
      readonly: true,
      renderCell: DateColumn,
      width: -10,
      sortProps: {
        ariaLabelAscending: "Sorted new to older",
        ariaLabelDescending: "Sorted older to new",
        sortOrder:
          UserPreferencesInstance.selectedDefaultSorting === "asc"
            ? SortOrder.ascending
            : SortOrder.descending,
      },
    },
    {
      id: "reviewers",
      name: "Reviewers",
      renderCell: ReviewersColumn,
      width: -20,
    },
  ];

  private listHeaderColumns: IHeaderCommandBarItem[] = [
    {
      id: "help",
      text: "Help",
      isPrimary: false,
      tooltipProps: { text: "Help" },
      onActivate: () => {
        this.isDialogOpen.value = true;
      },
      iconProps: {
        iconName: "fabric-icon ms-Icon--Help",
      },
    },
  ];
}
