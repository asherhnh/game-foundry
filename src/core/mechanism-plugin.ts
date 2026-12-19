import type { MechanismAdapter } from "../agent/mechanism-adapters.js";
import type { LabContribution } from "./lab-registry.js";

export type LabPlugin = {
  id: string;
  mechanism: MechanismAdapter;
  lab: LabContribution;
};
