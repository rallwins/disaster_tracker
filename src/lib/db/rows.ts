import { createHash } from "node:crypto";
import type { DisasterEvent, EventHistoryEntry } from "../types";

/** Fields that define "the source changed". Excludes ingestion time and raw payload noise. */
export function contentHash(e: DisasterEvent): string {
  const material = [
    e.title, e.description, e.hazardType, e.severity, e.severityBasis, e.severityDetail ?? "", e.status, e.statusBasis,
    e.country ?? "", e.region ?? "", e.locationName, e.latitude, e.longitude, e.magnitude ?? "", e.depthKm ?? "",
    e.eventTimestamp, e.sourceUpdatedAt, e.sourceUrl, e.verificationStatus, e.dataQuality,
  ];
  return createHash("sha256").update(JSON.stringify(material)).digest("hex");
}

export function toRow(e: DisasterEvent) {
  return {
    id: e.id,
    provider_id: e.providerId,
    provider_event_id: e.providerEventId,
    title: e.title,
    description: e.description,
    hazard_type: e.hazardType,
    severity: e.severity,
    severity_basis: e.severityBasis,
    severity_detail: e.severityDetail ?? null,
    status: e.status,
    status_basis: e.statusBasis,
    country: e.country ?? null,
    region: e.region ?? null,
    location_name: e.locationName,
    latitude: e.latitude,
    longitude: e.longitude,
    magnitude: e.magnitude ?? null,
    depth_km: e.depthKm ?? null,
    event_timestamp: e.eventTimestamp,
    source_updated_at: e.sourceUpdatedAt,
    source_url: e.sourceUrl,
    verification_status: e.verificationStatus,
    data_quality: e.dataQuality,
    raw_payload: e.raw ?? {},
    content_hash: contentHash(e),
  };
}

type Row = Record<string, unknown>;
const opt = <T>(v: unknown) => (v === null || v === undefined ? undefined : (v as T));
const ts = (v: unknown) => new Date(v as string).toISOString();

export function fromRow(r: Row): DisasterEvent {
  const also = opt<DisasterEvent["alsoReportedBy"]>(r.also_reported_by);
  return {
    id: r.id as string,
    providerId: r.provider_id as string,
    providerEventId: r.provider_event_id as string,
    title: r.title as string,
    description: (r.description as string) ?? "",
    hazardType: r.hazard_type as DisasterEvent["hazardType"],
    severity: r.severity as DisasterEvent["severity"],
    severityBasis: r.severity_basis as string,
    severityDetail: opt(r.severity_detail),
    status: r.status as DisasterEvent["status"],
    statusBasis: r.status_basis as string,
    country: opt(r.country),
    region: opt(r.region),
    locationName: r.location_name as string,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    magnitude: r.magnitude == null ? undefined : Number(r.magnitude),
    depthKm: r.depth_km == null ? undefined : Number(r.depth_km),
    eventTimestamp: ts(r.event_timestamp),
    sourceUpdatedAt: ts(r.source_updated_at),
    ingestedAt: ts(r.ingested_at),
    sourceUrl: r.source_url as string,
    verificationStatus: r.verification_status as DisasterEvent["verificationStatus"],
    dataQuality: r.data_quality as DisasterEvent["dataQuality"],
    alsoReportedBy: also && also.length ? also : undefined,
    raw: opt(r.raw_payload),
  };
}

export function historyFromRow(r: Row): EventHistoryEntry {
  return {
    recordedAt: ts(r.recorded_at),
    changeType: r.change_type as EventHistoryEntry["changeType"],
    changedFields: (r.changed_fields as string[]) ?? [],
    severity: r.severity as EventHistoryEntry["severity"],
    status: r.status as EventHistoryEntry["status"],
    magnitude: r.magnitude == null ? undefined : Number(r.magnitude),
    title: r.title as string,
    sourceUpdatedAt: ts(r.source_updated_at),
  };
}
