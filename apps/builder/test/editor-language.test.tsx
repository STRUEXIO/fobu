import { FormDefinition } from "@fobu/schema";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { resolveLanguage, setEditorLanguage } from "../src/lib/editorLanguage";
import { LoginPage } from "../src/pages/LoginPage";
import { workshop } from "@fobu/examples";
import { useEditor } from "../src/lib/store";
import { api } from "../src/lib/api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setEditorLanguage("de");
  localStorage.removeItem("fobu.editor.language");
});

it("prefers an explicit editor choice and falls back to German for unsupported locales", () => {
  expect(resolveLanguage("de", "en-US")).toBe("de");
  expect(resolveLanguage("en", "de-AT")).toBe("en");
  expect(resolveLanguage(null, "en-GB")).toBe("en");
  expect(resolveLanguage("invalid", "fr")).toBe("de");
});

it("changes the editor language without resetting input or the form preference", async () => {
  vi.spyOn(api, "ssoOptions").mockResolvedValue({ providers: [], passwordLogin: "all" });
  useEditor.getState().load(FormDefinition.parse(workshop));
  const before = structuredClone(useEditor.getState().def);
  setEditorLanguage("de");
  await act(async () => { render(<LoginPage onLoggedIn={() => {}} />); });
  fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "test@example.org" } });
  fireEvent.change(screen.getByLabelText("Editorsprache"), { target: { value: "en" } });
  expect(screen.getByDisplayValue("test@example.org")).toBe(screen.getByLabelText("Email"));
  expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem("fobu.editor.language")).toBe("en");
  expect(useEditor.getState().def).toEqual(before);
  fireEvent.change(screen.getByLabelText("Editor language"), { target: { value: "de" } });
  expect(screen.getByLabelText("Passwort")).toBeTruthy();
});
