import { USER_SETTINGS_STORE_KEY } from "../common";
import { extensionStorage } from "../services/ExtensionStorageService";

export class UserPreferences {
  public showFilterByDefault: boolean = true;
  public openPRNewWindow: boolean = true;
  public selectedProjects: string[] = [];
  public topNumberCompletedAbandoned: number = 25;
  public selectedDefaultSorting: string = "desc";
  public defaultGroupBy: string = "none";
  public hideDraftsInAll: boolean = true;
  public overrideRepoApprovalRules: boolean = false;
  public minApprovalsForReady: number = 1;
  public countedReviewers: string = "";
  public countedReviewerIds: string[] = [];
  public requireCommentsResolved: boolean = true;
  public stalePrDays: number = 7;

  constructor(public lastVisit: Date = new Date()) {
    this.restoreToDefaults();
  }

  restoreToDefaults = (): void => {
    this.showFilterByDefault = true;
    this.openPRNewWindow = true;
    this.selectedProjects = [];
    this.topNumberCompletedAbandoned = 25;
    this.selectedDefaultSorting = "desc";
    this.defaultGroupBy = "none";
    this.hideDraftsInAll = true;
    this.overrideRepoApprovalRules = false;
    this.minApprovalsForReady = 1;
    this.countedReviewers = "";
    this.countedReviewerIds = [];
    this.requireCommentsResolved = true;
    this.stalePrDays = 7;
  };

  save = () => {
    this.lastVisit = new Date();
    localStorage.setItem(USER_SETTINGS_STORE_KEY, JSON.stringify(this));
    extensionStorage.setUserValue(USER_SETTINGS_STORE_KEY, this);
  };

  loadAsync = async () => {
    const remote = await extensionStorage.getUserValue<UserPreferences>(USER_SETTINGS_STORE_KEY);
    if (remote) {
      this.applyLoaded(remote);
    }
  };

  private applyLoaded = (cachedUserSettings: UserPreferences) => {
    const savedDate = cachedUserSettings.lastVisit
      ? new Date(cachedUserSettings.lastVisit.toString())
      : new Date();

    this.lastVisit = savedDate;
    this.selectedDefaultSorting = cachedUserSettings.selectedDefaultSorting !== undefined
      ? cachedUserSettings.selectedDefaultSorting
      : this.selectedDefaultSorting;
    this.openPRNewWindow = cachedUserSettings.openPRNewWindow !== undefined
      ? cachedUserSettings.openPRNewWindow
      : this.openPRNewWindow;
    this.selectedProjects = cachedUserSettings.selectedProjects !== undefined
      ? cachedUserSettings.selectedProjects
      : this.selectedProjects;
    this.showFilterByDefault = cachedUserSettings.showFilterByDefault !== undefined
      ? cachedUserSettings.showFilterByDefault
      : this.showFilterByDefault;
    this.topNumberCompletedAbandoned = cachedUserSettings.topNumberCompletedAbandoned !== undefined
      ? cachedUserSettings.topNumberCompletedAbandoned
      : this.topNumberCompletedAbandoned;
    this.defaultGroupBy = cachedUserSettings.defaultGroupBy !== undefined
      ? cachedUserSettings.defaultGroupBy
      : this.defaultGroupBy;
    this.hideDraftsInAll = cachedUserSettings.hideDraftsInAll !== undefined
      ? cachedUserSettings.hideDraftsInAll
      : this.hideDraftsInAll;
    this.overrideRepoApprovalRules = cachedUserSettings.overrideRepoApprovalRules !== undefined
      ? cachedUserSettings.overrideRepoApprovalRules
      : this.overrideRepoApprovalRules;
    this.minApprovalsForReady = cachedUserSettings.minApprovalsForReady !== undefined
      ? cachedUserSettings.minApprovalsForReady
      : this.minApprovalsForReady;
    this.countedReviewers = cachedUserSettings.countedReviewers !== undefined
      ? cachedUserSettings.countedReviewers
      : this.countedReviewers;
    this.countedReviewerIds = cachedUserSettings.countedReviewerIds !== undefined
      ? cachedUserSettings.countedReviewerIds
      : this.countedReviewerIds;
    this.requireCommentsResolved = cachedUserSettings.requireCommentsResolved !== undefined
      ? cachedUserSettings.requireCommentsResolved
      : this.requireCommentsResolved;
    this.stalePrDays = cachedUserSettings.stalePrDays !== undefined
      ? cachedUserSettings.stalePrDays
      : this.stalePrDays;
  };

  load = () => {
    try {
      const cachedInstance = localStorage.getItem(USER_SETTINGS_STORE_KEY);

      if (!cachedInstance || cachedInstance.length === 0) {
        return;
      }

      const cachedUserSettings: UserPreferences = JSON.parse(cachedInstance);
      this.applyLoaded(cachedUserSettings);
    } catch (error) {
      this.restoreToDefaults();
    }
  };
}
