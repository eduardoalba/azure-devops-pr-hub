import * as DevOps from "azure-devops-extension-sdk";
import { IExtensionDataManager, IExtensionDataService } from "azure-devops-extension-api";
import { getCommonServiceIdsValue } from "../models/constants";

export interface IPrReviewSnapshot {
  prId: number;
  lastSeenCommitId?: string;
  lastMyVote: number;
  reviewedAt: string;
}

export type ReviewSnapshotMap = Record<number, IPrReviewSnapshot>;

const REVIEW_SNAPSHOTS_KEY = "prmh_review_snapshots_v1";
const MAX_STORED_SNAPSHOTS = 300;

class ExtensionStorageService {
  private dataManagerPromise?: Promise<IExtensionDataManager | undefined>;

  private async getDataManager(): Promise<IExtensionDataManager | undefined> {
    if (!this.dataManagerPromise) {
      this.dataManagerPromise = (async () => {
        try {
          const dataService = await DevOps.getService<IExtensionDataService>(
            getCommonServiceIdsValue("ExtensionDataService")
          );
          const extensionContext = DevOps.getExtensionContext();
          const accessToken = await DevOps.getAccessToken();
          return await dataService.getExtensionDataManager(extensionContext.id, accessToken);
        } catch {
          return undefined;
        }
      })();
    }
    return this.dataManagerPromise;
  }

  public async getUserValue<T>(key: string): Promise<T | undefined> {
    try {
      const manager = await this.getDataManager();
      if (manager) {
        const value = await manager.getValue<T>(key, { scopeType: "User" });
        if (value !== undefined && value !== null) {
          return value;
        }
      }
    } catch {
      // Fallback to localStorage below
    }

    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : undefined;
    } catch {
      return undefined;
    }
  }

  public async setUserValue<T>(key: string, value: T): Promise<void> {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore quota errors on localStorage
    }

    try {
      const manager = await this.getDataManager();
      if (manager) {
        await manager.setValue<T>(key, value, { scopeType: "User" });
      }
    } catch {
      // Already persisted in localStorage as fallback
    }
  }

  public async removeUserValue(key: string): Promise<void> {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }

    try {
      const manager = await this.getDataManager();
      if (manager) {
        await manager.setValue(key, null, { scopeType: "User" });
      }
    } catch {
      // Ignore
    }
  }
}

export const extensionStorage = new ExtensionStorageService();

class ReviewMemoryStore {
  private cache: ReviewSnapshotMap = {};
  private loaded = false;

  public async load(): Promise<ReviewSnapshotMap> {
    if (this.loaded) {
      return this.cache;
    }
    const stored = await extensionStorage.getUserValue<ReviewSnapshotMap>(REVIEW_SNAPSHOTS_KEY);
    this.cache = stored && typeof stored === "object" ? stored : {};
    this.loaded = true;
    return this.cache;
  }

  public getSnapshot(prId: number): IPrReviewSnapshot | undefined {
    return this.cache[prId];
  }

  public async saveSnapshot(snapshot: IPrReviewSnapshot): Promise<void> {
    await this.load();
    this.cache[snapshot.prId] = snapshot;
    this.trimCache();
    await extensionStorage.setUserValue(REVIEW_SNAPSHOTS_KEY, this.cache);
  }

  private trimCache(): void {
    const entries = Object.values(this.cache);
    if (entries.length <= MAX_STORED_SNAPSHOTS) {
      return;
    }
    entries.sort((a, b) => new Date(b.reviewedAt).getTime() - new Date(a.reviewedAt).getTime());
    const trimmed: ReviewSnapshotMap = {};
    entries.slice(0, MAX_STORED_SNAPSHOTS).forEach((item) => {
      trimmed[item.prId] = item;
    });
    this.cache = trimmed;
  }
}

export const reviewMemoryStore = new ReviewMemoryStore();
