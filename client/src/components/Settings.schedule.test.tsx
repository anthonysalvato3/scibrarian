// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { Settings } from "./Settings";
import { createSources, SourcesContext, type SourcesApi } from "../lib/sources";
import type { ViewerCache } from "../lib/viewerCache";
import type { AppSettings } from "../types";

afterEach(cleanup);

// The Automatic checks and NCBI forms: two panels, each saved by its own button,
// but for the polling switch, which saves itself the moment it changes.
//
// What's pinned is what each save sends. The switch sends only itself: it hides
// the schedule while it is off, and a hidden field must not ride along, since
// an edit to it is not what the reader is saving and an invalid one would fail
// the save on a field they cannot see. And each form sends only its own keys
// and takes back only those, so an edit waiting in the other is left alone.
// Open Library's switch, which saves itself the same way, is here too.
//
// pro={null} so ProPanel never mounts, as in the other Settings tests.
const api = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock("../api", () => ({ api }));

// Settings lists the topics from the sources store, which these tests leave
// empty.
const sources = createSources(api as unknown as SourcesApi);
const withSources = ({ children }: { children: ReactNode }) => (
  <SourcesContext.Provider value={sources}>{children}</SourcesContext.Provider>
);

const SAVED: AppSettings = {
  ncbi_email: "",
  poll_cron: "0 6 * * *",
  poll_enabled: false,
  library_open: false,
  has_api_key: false,
  alert_email_enabled: false,
  alert_email_to: "",
  smtp_host: "",
  smtp_port: "",
  smtp_user: "",
  smtp_from: "",
  has_smtp_pass: false,
  alert_email_off_reason: "",
  share_urls: [],
  desktop: false,
};

const NO_CACHE: ViewerCache = {
  cache: null,
  clearing: false,
  confirming: false,
  reload: () => {},
  requestClear: async () => null,
  proceed: () => {},
  cancel: () => {},
};

beforeEach(() => {
  vi.clearAllMocks();
  api.updateSettings.mockImplementation(async (patch: Partial<AppSettings>) => ({ ...SAVED, ...patch }));
});

async function renderSettings(settings: AppSettings = SAVED) {
  api.getSettings.mockResolvedValue(settings);
  render(
    <Settings
      pro={null}
      viewerCache={NO_CACHE}
      onAddTopic={() => {}}
      onEditTopic={() => {}}
      onPairingChanged={() => {}}
      onSharingChanged={() => {}}
      onPapersRemoved={() => {}}
    />,
    { wrapper: withSources }
  );
  await screen.findByRole("switch", { name: POLL_SWITCH });
}

const POLL_SWITCH = "Check for new papers automatically";
const pollSwitch = () => screen.getByRole("switch", { name: POLL_SWITCH });
const schedule = () => screen.queryByRole("textbox", { name: /^Schedule/ }) as HTMLInputElement | null;
const email = () => screen.getByRole("textbox", { name: "Contact email" }) as HTMLInputElement;
const saveSchedule = () => screen.getByRole("button", { name: "Save schedule" }) as HTMLButtonElement;
const saveNcbi = () => screen.getByRole("button", { name: "Save NCBI settings" }) as HTMLButtonElement;
// Flips the switch and lets its save answer.
const flip = () =>
  act(async () => {
    fireEvent.click(pollSwitch());
  });
// The switch's field: its name, its help icon, and the pill that reports a save.
const switchField = () => within(pollSwitch().closest(".field") as HTMLElement);
const librarySwitch = () => screen.getByRole("switch", { name: "Open Library" }) as HTMLInputElement;
// A shared server, so the Sharing panel shows Open Library.
const SHARED: AppSettings = { ...SAVED, share_urls: ["http://192.0.2.10:3001"] };

// The next save, held until the test answers it.
function holdNextSave() {
  let answer!: { resolve: (s: AppSettings) => void; reject: (e: Error) => void };
  api.updateSettings.mockReturnValueOnce(
    new Promise<AppSettings>((resolve, reject) => (answer = { resolve, reject }))
  );
  return () => answer;
}

describe("the switch", () => {
  it("saves itself, and only itself", async () => {
    await renderSettings();
    await flip();
    expect(api.updateSettings).toHaveBeenCalledTimes(1);
    expect(api.updateSettings).toHaveBeenCalledWith({ poll_enabled: true });
    expect(saveSchedule().disabled).toBe(true);

    await flip();
    expect(api.updateSettings).toHaveBeenLastCalledWith({ poll_enabled: false });
  });

  // Beside its name, as Open Library's does, rather than in a banner above the
  // form that would push the form down.
  it("says it saved beside its name", async () => {
    await renderSettings();
    expect(switchField().queryByText("Saved")).toBeNull();
    await flip();
    expect(switchField().getByText("Saved")).toBeTruthy();
    expect(screen.queryByText("Settings saved.")).toBeNull();
  });

  it("goes back, and says why, when the save fails", async () => {
    api.updateSettings.mockRejectedValue(new Error("Server unreachable"));
    await renderSettings();
    await flip();
    expect(screen.getByText("Server unreachable")).toBeTruthy();
    expect((pollSwitch() as HTMLInputElement).checked).toBe(false);
    expect(switchField().queryByText("Saved")).toBeNull();
    expect(schedule()).toBeNull();
  });

  it("stops saying it saved when the next save fails", async () => {
    await renderSettings();
    await flip();
    expect(switchField().getByText("Saved")).toBeTruthy();
    api.updateSettings.mockRejectedValueOnce(new Error("Server unreachable"));
    await flip();
    expect((pollSwitch() as HTMLInputElement).checked).toBe(true);
    expect(switchField().queryByText("Saved")).toBeNull();
  });

  // Two saves out, each failing in turn, left it on while the server said off.
  it("ignores a flip while its save is on its way", async () => {
    const answer = holdNextSave();
    await renderSettings();
    fireEvent.click(pollSwitch());
    fireEvent.click(pollSwitch());
    expect(api.updateSettings).toHaveBeenCalledTimes(1);
    expect((pollSwitch() as HTMLInputElement).checked).toBe(true);

    await act(async () => answer().reject(new Error("Server unreachable")));
    expect((pollSwitch() as HTMLInputElement).checked).toBe(false);
    await flip();
    expect(api.updateSettings).toHaveBeenLastCalledWith({ poll_enabled: true });
  });
});

describe("the Open Library switch", () => {
  it("ignores a flip while its save is on its way", async () => {
    const answer = holdNextSave();
    await renderSettings(SHARED);
    fireEvent.click(librarySwitch());
    fireEvent.click(librarySwitch());
    expect(api.updateSettings).toHaveBeenCalledTimes(1);
    expect(librarySwitch().checked).toBe(true);

    await act(async () => answer().reject(new Error("Server unreachable")));
    expect(librarySwitch().checked).toBe(false);
  });

  // It used to put back the whole of the settings as they were before it,
  // undoing on screen a flip of the polling switch the server had saved.
  it("takes back only itself when its save fails", async () => {
    const answer = holdNextSave();
    await renderSettings(SHARED);
    fireEvent.click(librarySwitch());
    await flip();
    expect(api.updateSettings).toHaveBeenLastCalledWith({ poll_enabled: true });

    await act(async () => answer().reject(new Error("Server unreachable")));
    expect(librarySwitch().checked).toBe(false);
    expect((pollSwitch() as HTMLInputElement).checked).toBe(true);
    expect(schedule()).not.toBeNull();
  });
});

describe("the schedule", () => {
  it("is shown, with its Save, only while polling is on", async () => {
    await renderSettings();
    expect(schedule()).toBeNull();
    expect(screen.queryByRole("button", { name: "Save schedule" })).toBeNull();
    await flip();
    expect(schedule()!.value).toBe("0 6 * * *");
    expect(saveSchedule()).toBeTruthy();
    await flip();
    expect(schedule()).toBeNull();
    expect(screen.queryByRole("button", { name: "Save schedule" })).toBeNull();
  });

  it("is saved alone by Save schedule", async () => {
    await renderSettings({ ...SAVED, poll_enabled: true });
    fireEvent.change(schedule()!, { target: { value: "0 7 * * *" } });
    fireEvent.click(saveSchedule());
    await waitFor(() => expect(saveSchedule().disabled).toBe(true));
    expect(api.updateSettings).toHaveBeenCalledWith({ poll_cron: "0 7 * * *" });
  });

  it("isn't sent by the switch, and is back with it, still unsaved", async () => {
    await renderSettings({ ...SAVED, poll_enabled: true });
    fireEvent.change(schedule()!, { target: { value: "not a cron line" } });
    await flip();
    expect(api.updateSettings).toHaveBeenCalledWith({ poll_enabled: false });
    await flip();
    expect(api.updateSettings).toHaveBeenLastCalledWith({ poll_enabled: true });
    expect(schedule()!.value).toBe("not a cron line");
    expect(saveSchedule().disabled).toBe(false);
  });
});

describe("each form's save", () => {
  it("sends only its own keys, and leaves an edit in the other form alone", async () => {
    await renderSettings({ ...SAVED, poll_enabled: true });
    fireEvent.change(schedule()!, { target: { value: "0 7 * * *" } });
    fireEvent.change(email(), { target: { value: "reader@example.org" } });

    fireEvent.click(saveNcbi());
    await waitFor(() => expect(saveNcbi().disabled).toBe(true));
    expect(api.updateSettings).toHaveBeenCalledWith({ ncbi_email: "reader@example.org" });
    expect(schedule()!.value).toBe("0 7 * * *");
    expect(saveSchedule().disabled).toBe(false);

    fireEvent.click(saveSchedule());
    await waitFor(() => expect(saveSchedule().disabled).toBe(true));
    expect(api.updateSettings).toHaveBeenLastCalledWith({ poll_cron: "0 7 * * *" });
    expect(email().value).toBe("reader@example.org");
  });

  // The answer is what was saved, which a newer edit isn't. Taken over it, the
  // edit went, and Save went grey as though nothing were left to save.
  it("keeps an edit made while it was on its way", async () => {
    const answer = holdNextSave();
    await renderSettings({ ...SAVED, poll_enabled: true });
    fireEvent.change(schedule()!, { target: { value: "0 7 * * *" } });
    fireEvent.click(saveSchedule());
    fireEvent.change(schedule()!, { target: { value: "0 8 * * *" } });
    await act(async () => answer().resolve({ ...SAVED, poll_enabled: true, poll_cron: "0 7 * * *" }));
    expect(schedule()!.value).toBe("0 8 * * *");
    expect(saveSchedule().disabled).toBe(false);
  });

  it("keeps an API key typed while it was on its way", async () => {
    const answer = holdNextSave();
    await renderSettings();
    const key = screen.getByLabelText("NCBI API key") as HTMLInputElement;
    fireEvent.change(key, { target: { value: "first-key" } });
    fireEvent.click(saveNcbi());
    fireEvent.change(key, { target: { value: "second-key" } });
    await act(async () => answer().resolve({ ...SAVED, has_api_key: true }));
    expect(key.value).toBe("second-key");
    expect(saveNcbi().disabled).toBe(false);
  });

  it("reports in its own panel", async () => {
    await renderSettings();
    fireEvent.change(email(), { target: { value: "reader@example.org" } });
    fireEvent.click(saveNcbi());
    const saved = await screen.findByText("Settings saved.");
    expect(saved.closest("section")!.querySelector("h2")!.textContent).toBe("NCBI access");
  });
});
