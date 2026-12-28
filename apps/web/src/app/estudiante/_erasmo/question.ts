const STARTS =
  /^(que|cual|cuales|cuando|cuanto|cuanta|cuantos|cuantas|como|donde|quien|quienes|por que|porque|puedo|puede|tengo|hay|me|necesito|quiero|explica\w*|ayuda\w*|compara\w*|prepara\w*)\b/;

const simple = (text: string) =>
  text.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/**
 * Whether what is typed in the search reads as a question for Erasmo rather
 * than as the name of something: its marks, how it starts, or several words
 * that match nothing.
 */
export function looksLikeQuestion(text: string, matches: number): boolean {
  if (/[¿?]/.test(text)) return true;
  const words = text.trim().split(/\s+/).length;
  return (words >= 3 && STARTS.test(simple(text))) || (words >= 2 && !matches);
}
