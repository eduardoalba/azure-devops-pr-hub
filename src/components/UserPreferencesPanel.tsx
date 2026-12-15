import "./UserPreferencesPanel.scss";

import * as React from "react";
import * as DevOps from "azure-devops-extension-sdk";
import { Panel } from "azure-devops-ui/Panel";
import { TitleSize } from "azure-devops-ui/Header";
import { Toggle } from "azure-devops-ui/Toggle";
import { IListBoxItem } from "azure-devops-ui/ListBox";
import { ObservableValue } from "azure-devops-ui/Core/Observable";
import { DropdownMultiSelection } from "azure-devops-ui/Utilities/DropdownSelection";
import { Dropdown } from "azure-devops-ui/Dropdown";
import { TextField, TextFieldWidth } from "azure-devops-ui/TextField";
import {
  RadioButton,
  RadioButtonGroup,
  RadioButtonGroupDirection,
} from "azure-devops-ui/RadioButton";
import { UserPreferencesInstance } from "../common";
import { TeamProjectReference } from "azure-devops-extension-api/Core/Core";
import { Button } from "azure-devops-ui/Button";
import { extensionStorage } from "../services/ExtensionStorageService";

export interface IUserPreferenceUser {
  id: string;
  displayName: string;
}

export interface IUserSettingsProps {
  onDismiss: () => void;
  onSave: () => void;
  projects: TeamProjectReference[];
  users: IUserPreferenceUser[];
}

export function UserPreferencesPanel(props: IUserSettingsProps): JSX.Element {
  let extensionVersion = "dev";
  try {
    extensionVersion = DevOps.getExtensionContext().version || "dev";
  } catch {
    extensionVersion = "dev";
  }

  const sortDirectionItems: IListBoxItem[] = [
    { id: "desc", text: "Oldest First", iconProps: { iconName: "SortDown" } },
    { id: "asc", text: "Newest First", iconProps: { iconName: "SortUp" } },
  ];

  const groupByItems: IListBoxItem[] = [
    { id: "none", text: "None" },
    { id: "repo", text: "Repository" },
    { id: "targetBranch", text: "Target Branch" },
  ];

  const showFilterByDefault = new ObservableValue<boolean>(
    UserPreferencesInstance.showFilterByDefault
  );
  const openPRNewWindow = new ObservableValue<boolean>(
    UserPreferencesInstance.openPRNewWindow
  );
  const userSettingsSelectedProjects = new DropdownMultiSelection();

  if (
    UserPreferencesInstance.selectedProjects &&
    UserPreferencesInstance.selectedProjects.length
  ) {
    UserPreferencesInstance.selectedProjects.forEach((i) => {
      const foundIndex = props.projects.findIndex((p) => p.id === i);

      if (foundIndex >= 0) {
        userSettingsSelectedProjects.select(foundIndex);
      }
    });
  }

  const topNumberCompletedAbandoned = new ObservableValue<string>(
    UserPreferencesInstance.topNumberCompletedAbandoned.toString()
  );
  const selectedDefaultSorting = new ObservableValue<string>(
    UserPreferencesInstance.selectedDefaultSorting
  );
  const defaultGroupBy = new ObservableValue<string>(
    UserPreferencesInstance.defaultGroupBy || "none"
  );
  const hideDraftsInAll = new ObservableValue<boolean>(
    UserPreferencesInstance.hideDraftsInAll
  );
  const overrideRepoApprovalRules = new ObservableValue<boolean>(
    UserPreferencesInstance.overrideRepoApprovalRules
  );
  const minApprovalsForReady = new ObservableValue<string>(
    String(UserPreferencesInstance.minApprovalsForReady || 1)
  );
  const countedReviewerSelection = new DropdownMultiSelection();
  if (
    UserPreferencesInstance.countedReviewerIds &&
    UserPreferencesInstance.countedReviewerIds.length > 0
  ) {
    UserPreferencesInstance.countedReviewerIds.forEach((uid) => {
      const idx = props.users.findIndex((u) => u.id === uid);
      if (idx >= 0) {
        countedReviewerSelection.select(idx);
      }
    });
  }
  const requireCommentsResolved = new ObservableValue<boolean>(
    UserPreferencesInstance.requireCommentsResolved
  );
  const stalePrDays = new ObservableValue<string>(
    String(UserPreferencesInstance.stalePrDays || 7)
  );

  const restoreDefaults = (): void => {
    UserPreferencesInstance.restoreToDefaults();
    reloadValues();
  };

  const reloadValues = (): void => {
    userSettingsSelectedProjects.clear();
    showFilterByDefault.value = UserPreferencesInstance.showFilterByDefault;
    openPRNewWindow.value = UserPreferencesInstance.openPRNewWindow;

    if (
      UserPreferencesInstance.selectedProjects &&
      UserPreferencesInstance.selectedProjects.length
    ) {
      UserPreferencesInstance.selectedProjects.forEach((i) => {
        const foundIndex = props.projects.findIndex((p) => p.id === i);

        if (foundIndex >= 0) {
          userSettingsSelectedProjects.select(foundIndex);
        }
      });
    }

    topNumberCompletedAbandoned.value = UserPreferencesInstance.topNumberCompletedAbandoned.toString();

    selectedDefaultSorting.value =
      UserPreferencesInstance.selectedDefaultSorting;
    defaultGroupBy.value =
      UserPreferencesInstance.defaultGroupBy || "none";
    hideDraftsInAll.value = UserPreferencesInstance.hideDraftsInAll;
    overrideRepoApprovalRules.value = UserPreferencesInstance.overrideRepoApprovalRules;
    minApprovalsForReady.value = String(UserPreferencesInstance.minApprovalsForReady || 1);
    countedReviewerSelection.clear();
    if (
      UserPreferencesInstance.countedReviewerIds &&
      UserPreferencesInstance.countedReviewerIds.length > 0
    ) {
      UserPreferencesInstance.countedReviewerIds.forEach((uid) => {
        const idx = props.users.findIndex((u) => u.id === uid);
        if (idx >= 0) {
          countedReviewerSelection.select(idx);
        }
      });
    }
    requireCommentsResolved.value = UserPreferencesInstance.requireCommentsResolved;
    stalePrDays.value = String(UserPreferencesInstance.stalePrDays || 7);
  };

  return (
    <Panel
      onDismiss={() => {
        props.onDismiss();
      }}
      titleProps={{ text: "User Preferences", size: TitleSize.Medium }}
      description={
        "Configure your preferences for making this extension even better for you."
      }
      footerButtonProps={[
        {
          text: "Cancel",
          onClick: () => {
            UserPreferencesInstance.load();
            props.onDismiss();
          },
        },
        {
          text: "Restore Defaults",
          onClick: () => {
            restoreDefaults();
          },
        },
        {
          text: "Save",
          primary: true,
          onClick: () => {
            UserPreferencesInstance.save();
            props.onDismiss();
            props.onSave();
          },
        },
      ]}
    >
      <div className="feature-management-container">
        <div className="features-list body-m">
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Show Filters by Default
              </div>
              <Toggle
                offText={"Off"}
                onText={"On"}
                checked={showFilterByDefault}
                onChange={(event, value) => {
                  showFilterByDefault.value = value;
                  UserPreferencesInstance.showFilterByDefault = value;
                }}
              />
            </div>
            <div className="feature-description">
              Turn On/Off the Filter Bar by default.
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Open PR in a new Window
              </div>
              <Toggle
                offText={"Off"}
                onText={"On"}
                checked={openPRNewWindow}
                onChange={(event, value) => {
                  openPRNewWindow.value = value;
                  UserPreferencesInstance.openPRNewWindow = value;
                }}
              />
            </div>
            <div className="feature-description">
              Enable or disable opening the PR in a new Window or keep on the
              same.
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Hide Drafts in "All" Tab
              </div>
              <Toggle
                offText={"Off"}
                onText={"On"}
                checked={hideDraftsInAll}
                onChange={(event, value) => {
                  hideDraftsInAll.value = value;
                  UserPreferencesInstance.hideDraftsInAll = value;
                }}
              />
            </div>
            <div className="feature-description">
              Automatically select the "Not Draft" Status filter when switching to the "All" tab.
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">Default Grouping</div>
              <RadioButtonGroup
                onSelect={(selectedId) => {
                  defaultGroupBy.value = selectedId;
                  UserPreferencesInstance.defaultGroupBy = selectedId;
                }}
                selectedButtonId={defaultGroupBy}
                direction={RadioButtonGroupDirection.Horizontal}
              >
                {groupByItems.map((i) => {
                  return <RadioButton id={i.id} text={i.text} key={i.id} />;
                })}
              </RadioButtonGroup>
            </div>
            <div className="feature-description">
              Group pull requests by repository or target branch.
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">Hidden Built-in Tabs</div>
              <Button
                text="Restore Hidden Tabs"
                onClick={async () => {
                  await extensionStorage.setUserValue("prmh_hidden_builtin_tabs_v1", []);
                  props.onSave();
                }}
              />
            </div>
            <div className="feature-description">
              Restore any default tabs (To Review, My PRs, To Publish, All) that were hidden.
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">Default PR Sorting</div>
              <RadioButtonGroup
                onSelect={(selectedId) => {
                  selectedDefaultSorting.value = selectedId;
                  UserPreferencesInstance.selectedDefaultSorting = selectedId;
                }}
                selectedButtonId={selectedDefaultSorting}
                direction={RadioButtonGroupDirection.Horizontal}
              >
                {sortDirectionItems.map((i) => {
                  return <RadioButton id={i.id} text={i.text} key={i.id} />;
                })}
              </RadioButtonGroup>
            </div>
            <div className="feature-description">
              Select which preferred sorting you desire when the PRs are loaded
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Top Completed/Abandoned PRs
              </div>
              <TextField
                value={topNumberCompletedAbandoned}
                onChange={(e, newValue) => {
                  topNumberCompletedAbandoned.value = newValue;
                  UserPreferencesInstance.topNumberCompletedAbandoned = parseInt(
                    newValue
                  );
                }}
                placeholder=""
                readOnly={false}
                width={TextFieldWidth.auto}
              />
            </div>
            <div className="feature-description">
              Set the max number of Completed/Abandoned PRs (tabs).
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Override Repository Approval Rules
              </div>
              <Toggle
                offText={"Off"}
                onText={"On"}
                checked={overrideRepoApprovalRules}
                onChange={(_event, value) => {
                  overrideRepoApprovalRules.value = value;
                  UserPreferencesInstance.overrideRepoApprovalRules = value;
                }}
              />
            </div>
            <div className="feature-description">
              Off (default): follows each repository's Azure DevOps branch policies. On: uses your custom Min. Approvals and Counted Reviewers below.
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Min. Approvals for Release Ready
              </div>
              <TextField
                value={minApprovalsForReady}
                onChange={(_e, newValue) => {
                  minApprovalsForReady.value = newValue;
                  const parsed = parseInt(newValue, 10);
                  UserPreferencesInstance.minApprovalsForReady =
                    !isNaN(parsed) && parsed >= 0 ? parsed : 1;
                }}
                placeholder="1"
                width={TextFieldWidth.auto}
              />
            </div>
            <div className="feature-description">
              Minimum number of approvals required to mark a PR as Dark Green (Release Ready).
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Counted Reviewers (optional)
              </div>
              <Dropdown
                actions={[
                  {
                    className: "bolt-dropdown-action-right-button",
                    disabled: countedReviewerSelection.selectedCount === 0,
                    iconProps: { iconName: "Clear" },
                    text: "Clear",
                    onClick: () => {
                      countedReviewerSelection.clear();
                      UserPreferencesInstance.countedReviewerIds = [];
                    },
                  },
                ]}
                items={props.users.map((u) => ({
                  id: u.id,
                  text: u.displayName,
                }))}
                selection={countedReviewerSelection}
                placeholder="All reviewers (default)"
                showFilterBox={true}
                onSelect={(_event, item) => {
                  const ids = UserPreferencesInstance.countedReviewerIds || [];
                  const idx = ids.indexOf(item.id);
                  if (idx < 0) {
                    UserPreferencesInstance.countedReviewerIds = [...ids, item.id];
                  } else {
                    UserPreferencesInstance.countedReviewerIds = ids.filter(
                      (id) => id !== item.id
                    );
                  }
                }}
              />
            </div>
            <div className="feature-description">
              Select specific team members whose approvals count toward Min. Approvals. Leave empty to count all reviewers.
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Stale PR Threshold (days)
              </div>
              <TextField
                value={stalePrDays}
                onChange={(_e, newValue) => {
                  stalePrDays.value = newValue;
                  const parsed = parseInt(newValue, 10);
                  UserPreferencesInstance.stalePrDays =
                    !isNaN(parsed) && parsed > 0 ? parsed : 7;
                }}
                placeholder="7"
                width={TextFieldWidth.auto}
              />
            </div>
            <div className="feature-description">
              Highlight active non-draft PRs older than this many days in the When column (2x for critical).
            </div>
          </div>
          <div className="feature flex-grow">
            <div className="feature-header">
              <div className="feature-name title-xs">
                Require All Comments Resolved
              </div>
              <Toggle
                offText={"Off"}
                onText={"On"}
                checked={requireCommentsResolved}
                onChange={(_event, value) => {
                  requireCommentsResolved.value = value;
                  UserPreferencesInstance.requireCommentsResolved = value;
                }}
              />
            </div>
            <div className="feature-description">
              Require zero unresolved comments to mark a PR as Dark Green (Release Ready).
            </div>
          </div>
        </div>
        <div
          style={{
            fontSize: "11px",
            opacity: 0.65,
            textAlign: "right",
            marginTop: "8px",
          }}
        >
          PR Hub v{extensionVersion}
        </div>
      </div>
    </Panel>
  );
}
