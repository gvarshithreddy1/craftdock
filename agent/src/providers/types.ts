import type { ModSide, ModSource, ServerLoader } from '../db.js';

export interface ModSearchItem {
  source: ModSource;
  externalId: string;
  slug: string;
  name: string;
  summary: string;
  author: string;
  downloads: number;
  iconUrl: string | null;
  pageUrl: string;
  side: ModSide;
  categories: string[];
}

export interface ModDependency {
  source: ModSource;
  externalId: string;
  required: boolean;
}

export interface ModDownloadableVersion {
  source: ModSource;
  externalId: string;
  slug: string;
  name: string;
  versionId: string;
  versionNumber: string;
  fileName: string;
  downloadUrl: string;
  iconUrl: string | null;
  side: ModSide;
  dependencies: ModDependency[];
}

export interface SearchQuery {
  query: string;
  loader: ServerLoader;
  mcVersion: string;
  limit?: number;
  offset?: number;
}
