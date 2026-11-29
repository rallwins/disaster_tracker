import "server-only";
import { isDatabaseConfigured } from "../db/supabase";
import { databaseRepository } from "./database";
import { liveRepository } from "./live";
import type { EventRepository } from "./types";

export function getRepository(): EventRepository {
  return isDatabaseConfigured() ? databaseRepository : liveRepository;
}
export type { EventRepository, SearchQuery, SearchResult } from "./types";
