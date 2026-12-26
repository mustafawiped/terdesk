import type { ProjectState } from "../../lib/project";
import { t } from "../../i18n";

export const STATE: Record<ProjectState, string> = {
  new: t("Not set up yet"), setup: t("Setting up"), running: t("Running"), starting: t("Starting"), failed: t("Failed"), stopped: t("Stopped"), unknown: t("Unknown"),
};
export const dot = (s: ProjectState) => ({ new: "inactive", setup: "activating", running: "active", starting: "activating", failed: "failed", stopped: "inactive", unknown: "inactive" })[s];
