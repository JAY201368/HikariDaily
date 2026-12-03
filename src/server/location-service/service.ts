import "server-only";
import { LocationSchema } from "../../domain/schemas";
import type { Location } from "../../domain/types";
import { LocationError } from "../http/errors";
import { parseLocationQuery } from "../providers/geocoding/input";
import type { LocationSearchDependencies } from "./contracts";

const LocationSearchResultsSchema = LocationSchema.array().max(10);

export function createLocationSearchService(deps: LocationSearchDependencies) {
  return async function searchLocations(query: unknown): Promise<Location[]> {
    try {
      const validQuery = parseLocationQuery(query);
      const candidates = await deps.searchLocations(validQuery);
      const results = LocationSearchResultsSchema.safeParse(candidates);
      if (!results.success) throw new LocationError("LOCATION_UNAVAILABLE");
      return results.data;
    } catch (error) {
      throw error instanceof LocationError ? error : new LocationError("LOCATION_UNAVAILABLE");
    }
  };
}
