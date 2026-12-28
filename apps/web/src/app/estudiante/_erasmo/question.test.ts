import { expect, it } from "vitest";
import { looksLikeQuestion } from "./question";

it.each([
  ["¿plazos", 1],
  ["redes?", 3],
  ["qué me falta", 2],
  ["cuándo acaba el plazo", 0],
  ["por que redes es condicional", 0],
  ["algo que nadie encuentra", 0],
])("asks first: %s", (text, matches) => {
  expect(looksLikeQuestion(text, matches)).toBe(true);
});

it.each([
  ["plan", 2],
  ["Explorador de destinos", 1],
  ["zzz", 0],
  ["redes ii", 1],
  ["que", 4],
])("searches first: %s", (text, matches) => {
  expect(looksLikeQuestion(text, matches)).toBe(false);
});
