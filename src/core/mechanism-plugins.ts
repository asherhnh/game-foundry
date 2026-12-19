import {
  heatMechanismAdapter,
  jugMechanismAdapter,
  MechanismRegistry,
  pulseMechanismAdapter
} from "../agent/mechanism-adapters.js";
import { BalanceLabService } from "./balance-lab-service.js";
import { LabRegistry } from "./lab-registry.js";
import type { LabPlugin } from "./mechanism-plugin.js";
import { MicroLabService } from "./micro-lab-service.js";
import { PulseLabService } from "./pulse-lab-service.js";

export class GameMechanismCatalog {
  constructor(readonly plugins: LabPlugin[]) {}

  extend(plugin: LabPlugin): GameMechanismCatalog {
    if (this.plugins.some((item) => item.id === plugin.id || item.mechanism.kind === plugin.mechanism.kind)) {
      throw new Error(`Game mechanism plugin already registered: ${plugin.id}`);
    }
    return new GameMechanismCatalog([...this.plugins, plugin]);
  }

  mechanisms(): MechanismRegistry {
    return new MechanismRegistry(this.plugins.map((plugin) => plugin.mechanism));
  }
}

export function createDefaultGameMechanismCatalog(): GameMechanismCatalog {
  const heatPlugin: LabPlugin = {
    id: "heat_loop",
    mechanism: heatMechanismAdapter,
    lab: {
      descriptor: {
        id: "heat_loop",
        label: "Ember Heat Lab",
        shortLabel: "热量循环",
        mechanismKind: "heat_loop",
        description: "热量、停手、释放与破绽窗口的动作微实验。",
        controls: "Space 攻击 · S 停手 · R 释放 · Enter 重开 · Esc 退出",
        capabilities: {
          autoRun: true,
          strategySandbox: true,
          windowCapture: true,
          scriptedCapture: true,
          reviewAndDecide: true
        }
      },
      createRuntime: (deps) =>
        new MicroLabService(deps.database, deps.iterations, deps.evidence, deps.godot, deps.rootDir, deps.experiments),
      strategy: (state) => LabRegistry.heatStrategy(state),
      present: (session) => LabRegistry.presentHeat(session)
    }
  };
  const jugPlugin: LabPlugin = {
    id: "jug_puzzle",
    mechanism: jugMechanismAdapter,
    lab: {
      descriptor: {
        id: "jug_puzzle",
        label: "Lantern Jug Lab",
        shortLabel: "双壶量水",
        mechanismKind: "jug_puzzle",
        description: "回合制填满、倒空、互倒与目标水量的计划谜题。",
        controls: "1 填满大壶 · 2 倒空大壶 · 3 大→小 · 4 填满小壶 · 5 倒空小壶 · 6 小→大 · Enter 重开 · Esc 退出",
        capabilities: {
          autoRun: false,
          strategySandbox: true,
          windowCapture: true,
          scriptedCapture: true,
          reviewAndDecide: true
        }
      },
      createRuntime: (deps) =>
        new BalanceLabService(deps.database, deps.iterations, deps.evidence, deps.godot, deps.rootDir, deps.experiments),
      strategy: (state) => LabRegistry.jugStrategy(state),
      present: (session) => LabRegistry.presentJug(session)
    }
  };
  const pulsePlugin: LabPlugin = {
    id: "pulse_timing",
    mechanism: pulseMechanismAdapter,
    lab: {
      descriptor: {
        id: "pulse_timing",
        label: "Pulse Timing Lab",
        shortLabel: "节拍时机",
        mechanismKind: "pulse_timing",
        description: "移动目标进入命中区时单键敲击的时机判断实验。",
        controls: "Space 敲击 · Enter 重开 · Esc 退出",
        capabilities: {
          autoRun: false,
          strategySandbox: false,
          windowCapture: true,
          scriptedCapture: true,
          reviewAndDecide: true
        }
      },
      createRuntime: (deps) =>
        new PulseLabService(deps.database, deps.iterations, deps.evidence, deps.godot, deps.rootDir, deps.experiments),
      present: (session) => LabRegistry.presentPulse(session)
    }
  };
  return new GameMechanismCatalog([heatPlugin, jugPlugin, pulsePlugin]);
}
