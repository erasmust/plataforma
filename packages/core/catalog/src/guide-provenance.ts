type GuideIdentity = {
  sourceId: string;
  institutionId: string;
  connector: string;
  code: string | null;
};

type GuideProvenance = {
  institutionId: string;
  connector: string;
  code: string | null;
  captureId: string | null;
  fileHash: string | null;
  textHash: string | null;
  normalizer: string | null;
};

export function sameGuideProvenance(
  left: GuideProvenance,
  right: GuideProvenance,
): boolean {
  return (
    left.institutionId === right.institutionId &&
    left.connector === right.connector &&
    left.code !== null &&
    left.code === right.code &&
    Boolean(
      (left.captureId && left.captureId === right.captureId) ||
        (left.fileHash && left.fileHash === right.fileHash) ||
        (left.textHash &&
          left.textHash === right.textHash &&
          left.normalizer &&
          left.normalizer === right.normalizer),
    )
  );
}

/** Two readings of the page of one course, even if its text has changed. */
export function sameGuidePage(
  left: GuideIdentity,
  right: GuideIdentity,
): boolean {
  return (
    left.sourceId === right.sourceId &&
    left.institutionId === right.institutionId &&
    left.connector === right.connector &&
    left.code !== null &&
    left.code === right.code
  );
}
