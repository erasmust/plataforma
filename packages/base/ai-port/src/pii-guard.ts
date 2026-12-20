export type AiPiiViolationKind =
  | "email"
  | "phone"
  | "national_id"
  | "forbidden_field";

export type AiPiiViolation = {
  kind: AiPiiViolationKind;
  path: string;
};

/**
 * Thrown when personal data (emails, phone numbers, national IDs or personal
 * user fields) is detected in an AI port input. Never echoes offending values.
 */
export class AiPiiInputError extends Error {
  readonly code = "AI_PII_DETECTED" as const;
  readonly violations: readonly AiPiiViolation[];

  constructor(violations: readonly AiPiiViolation[]) {
    const summary = violations.map((v) => `${v.kind}@${v.path}`).join(", ");
    super(
      `ai-port: personal data is forbidden in AI inputs (${summary || "unknown"})`,
    );
    this.name = "AiPiiInputError";
    this.violations = Object.freeze([...violations]);
  }
}

const FORBIDDEN_NORMALIZED_KEYS = new Set([
  "email",
  "useremail",
  "studentemail",
  "coordinatoremail",
  "correo",
  "correoelectronico",
  "phone",
  "phonenumber",
  "telefono",
  "tel",
  "mobile",
  "movil",
  "userid",
  "studentid",
  "owneruserid",
  "actoruserid",
  "username",
  "studentname",
  "fullname",
  "firstname",
  "lastname",
  "surname",
  "apellidos",
  "nombrecompleto",
  "personaldata",
  "datospersonales",
  "dni",
  "nie",
  "nif",
  "passport",
  "pasaporte",
  "iban",
  "ssn",
  "address",
  "direccion",
  "birthdate",
  "fechanacimiento",
  "ipaddress",
  "clientip",
  "sessionid",
  "transcript",
  "expediente",
  "expedienteacademico",
  "professor",
  "profesor",
  "profesorado",
  "docente",
  "docentes",
  "lecturer",
  "lecturers",
  "instructor",
  "instructors",
  "coordinator",
  "coordinador",
  "examiner",
  "examinador",
]);

const EMAIL_PATTERNS: readonly RegExp[] = [
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  /\bmailto:/i,
];

const PHONE_PATTERNS: readonly RegExp[] = [
  // International numbers with country prefix (+34 612 345 678, +44-20-7946-0958, 0034 914975000).
  /(?:^|[^\w])(?:\+|00)[1-9]\d{0,2}[\s.-]?(?:\(?\d{1,4}\)?[\s.-]?){2,4}\d{2,4}(?!\d)/,
  // Contiguous international numbers (+34612345678, 0034612345678).
  /(?:^|[^\w])(?:\+|00)[1-9]\d{7,14}(?!\d)/,
  // Explicitly labeled phone numbers (tel:, tfno:, teléfono:, phone:, móvil:, fax:).
  /\b(?:tel(?:[eé]fono|\.)?|tfno\.?|telf\.?|phone|m[oó]vil|mobile|fax)\s*[:#-]?\s*(?:\+|00)?\(?\d[\d\s().-]{6,17}\d/i,
  // Grouped Spanish/European 9-digit mobile or landline numbers (612 345 678, 91-497-50-00).
  /(?<!\d)[6789]\d{2}(?:[\s.-]\d{3}[\s.-]\d{3}|[\s.-]\d{2}[\s.-]\d{2}[\s.-]\d{2})(?!\d)/,
  /(?<!\d)[89]\d[\s.-]\d{3}[\s.-]\d{2}[\s.-]\d{2}(?!\d)/,
  // Parenthesized area-code phone numbers ((91) 497 5000, (555) 123-4567).
  /\(\d{2,4}\)\s?\d{3,4}[\s.-]\d{3,4}(?!\d)/,
];

const NATIONAL_ID_PATTERN =
  /(?<![A-Za-z0-9-])(?:[0-9]{8}|[XYZ][0-9]{7})[-\s]?[TRWAGMYFPDXBNJZSQVHLCKE](?![A-Za-z0-9-])/;

function normalizeKeyAscii(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isForbiddenKey(key: string): boolean {
  return (
    FORBIDDEN_NORMALIZED_KEYS.has(normalizeKeyAscii(key.normalize("NFD"))) ||
    FORBIDDEN_NORMALIZED_KEYS.has(normalizeKeyAscii(key))
  );
}

// Canonical UUIDs (the ids of editions, fragments and rules in prompts). A
// segment such as "-0012-3456" would otherwise read as a "00"-prefixed
// international number, failing about one prompt in five at random.
const UUID_PATTERN =
  /(?<![0-9a-f])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f])/gi;

function scanString(
  text: string,
  path: string,
  violations: AiPiiViolation[],
): void {
  if (EMAIL_PATTERNS.some((pattern) => pattern.test(text))) {
    violations.push({ kind: "email", path });
  }
  // Each UUID becomes a word, so digits around it never join into a number.
  const withoutIds = text.replace(UUID_PATTERN, " uuid ");
  // Keep the original matches. Composition can change word boundaries.
  const composed = withoutIds.normalize("NFC");
  if (
    PHONE_PATTERNS.some(
      (pattern) =>
        pattern.test(withoutIds) ||
        (composed !== withoutIds && pattern.test(composed)),
    )
  ) {
    violations.push({ kind: "phone", path });
  }
  if (NATIONAL_ID_PATTERN.test(withoutIds)) {
    violations.push({ kind: "national_id", path });
  }
}

function walkValue(
  value: unknown,
  path: string,
  violations: AiPiiViolation[],
  seen: Set<unknown>,
): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    scanString(value, path, violations);
    return;
  }
  if (typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      walkValue(value[index], `${path}[${index}]`, violations, seen);
    }
    return;
  }

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const childPath = path ? `${path}.${key}` : key;
    if (isForbiddenKey(key)) {
      violations.push({ kind: "forbidden_field", path: childPath });
    }
    walkValue(child, childPath, violations, seen);
  }
}

/**
 * Scans an arbitrary input payload for emails, phone numbers, national IDs
 * and forbidden user/personal field names.
 */
export function scanForPii(
  input: unknown,
  rootPath = "input",
): AiPiiViolation[] {
  const violations: AiPiiViolation[] = [];
  walkValue(input, rootPath, violations, new Set());
  return violations;
}

/**
 * Throws `AiPiiInputError` if any PII or forbidden user field is detected.
 */
export function assertNoPiiInput(input: unknown, rootPath = "input"): void {
  const violations = scanForPii(input, rootPath);
  if (violations.length > 0) {
    throw new AiPiiInputError(violations);
  }
}
