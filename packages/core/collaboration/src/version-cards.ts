import { randomUUID } from "node:crypto";
import { Assignments, type MobilityCase } from "./assignments.ts";
import {
  type CardVersion,
  projectCard,
  type VersionCard,
} from "./version-card-projection.ts";

type AssignmentInputs = ConstructorParameters<typeof Assignments>;
export type SubjectReference = { grantId: string; subjectCode: string };
type Selection = {
  id: string;
  versionKey: string;
  selectedDoubtIds: readonly string[];
  revision: number;
  coordinatorId: string;
  validUntil: number;
};

function matchesCase(version: CardVersion, mobility: MobilityCase) {
  return (
    version.caseCode === mobility.code &&
    version.ownerId === mobility.ownerId &&
    version.institutionId === mobility.institutionId &&
    version.centreId === mobility.centreId &&
    version.destinationId === mobility.destinationId &&
    version.academicYear === mobility.academicYear &&
    version.period === mobility.period
  );
}

/** Isolated rehearsal. Versions come from the fixture, never from a preview command.
 * Keep one pending preview and one independent, revocable grant per case. */
export class VersionCards extends Assignments {
  readonly #versions = new Map<string, CardVersion | null>();
  readonly #pending = new Map<string, Selection>();
  readonly #grants = new Map<string, Selection>();

  constructor(
    cases: AssignmentInputs[0],
    resolve: AssignmentInputs[1],
    clock: AssignmentInputs[2],
    versions: readonly CardVersion[] = [],
  ) {
    super(cases, resolve, clock);
    for (const version of versions) {
      if (typeof version?.versionId !== "string") continue;
      const key = version.versionId.trim().toLowerCase();
      // A repeated identity is ambiguous even if one of its cases matches.
      this.#versions.set(
        key,
        this.#versions.has(key) ? null : structuredClone(version),
      );
    }
  }

  preview(
    id: string,
    code: string,
    versionId: string,
    selectedDoubtIds: readonly string[],
    validUntil: number,
  ) {
    const access = this.access(id, code, "rehearsal.card.preview");
    if (!access) return null;
    this.#pending.delete(code);
    if (typeof versionId !== "string" || !Array.isArray(selectedDoubtIds))
      return null;
    const { assignment, mobility, at } = access;
    const versionKey = versionId.trim().toLowerCase();
    const version = this.#versions.get(versionKey);
    if (
      !assignment ||
      !versionKey ||
      version?.versionId !== versionId ||
      !matchesCase(version, mobility) ||
      !Number.isFinite(validUntil) ||
      validUntil <= at ||
      validUntil > assignment.validUntil
    )
      return null;
    const questions = [...selectedDoubtIds];
    const card = projectCard(version, questions);
    if (!card) return null;
    const previewId = randomUUID();
    const { coordinatorId, revision } = assignment;
    this.#pending.set(code, {
      id: previewId,
      versionKey,
      selectedDoubtIds: questions,
      coordinatorId,
      revision,
      validUntil,
    });
    return {
      previewId,
      coordinatorId,
      validUntil,
      card,
    };
  }

  grant(id: string, code: string, previewId: string) {
    const access = this.access(id, code, "rehearsal.card.grant");
    if (!access) return null;
    const pending = this.#pending.get(code);
    if (!pending || pending.id !== previewId) return null;
    this.#pending.delete(code);
    const { assignment, at } = access;
    if (
      !assignment ||
      pending.revision !== assignment.revision ||
      pending.coordinatorId !== assignment.coordinatorId ||
      pending.validUntil <= at ||
      pending.validUntil > assignment.validUntil
    )
      return null;
    const grantId = randomUUID();
    this.#grants.set(code, { ...pending, id: grantId });
    return grantId;
  }

  #activeGrant(code: string, revision: number, at: number, grantId: string) {
    const grant = this.#grants.get(code);
    return grant &&
      grant.id === grantId &&
      grant.revision === revision &&
      at < grant.validUntil
      ? grant
      : null;
  }

  // The caller has authorized the conversation and its exact assignment.
  // Only test membership in the approved projection, never return the card.
  protected hasSharedSubject(
    code: string,
    revision: number,
    at: number,
    ref: SubjectReference,
  ) {
    const grant = this.#activeGrant(code, revision, at, ref.grantId);
    if (!grant) return false;
    const version = this.#versions.get(grant.versionKey);
    return version?.subjects.some((s) => s.code === ref.subjectCode) ?? false;
  }

  readCard(id: string, code: string, grantId: string): VersionCard | null {
    const access = this.access(id, code, "rehearsal.card.read");
    if (!access?.assignment) return null;
    const grant = this.#activeGrant(
      code,
      access.assignment.revision,
      access.at,
      grantId,
    );
    if (!grant || grant.coordinatorId !== id) return null;
    const version = this.#versions.get(grant.versionKey);
    return version ? projectCard(version, grant.selectedDoubtIds) : null;
  }

  withdraw(id: string, code: string, grantId: string) {
    if (!this.access(id, code, "rehearsal.card.withdraw")) return false;
    const grant = this.#grants.get(code);
    if (!grant || grant.id !== grantId) return false;
    this.#pending.delete(code);
    return this.#grants.delete(code);
  }
}
