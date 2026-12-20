import { useState } from "react";
import { Check, FlaskConical, Lock, RotateCcw } from "lucide-react";

export type ExperimentDesignInput = {
  name: string;
  hypothesis: string;
  targetPlayers: string;
  positiveSignal: string;
  negativeSignal: string;
  ambiguousSignal: string;
  evidenceKind: "player_behavior" | "echo";
  requiredParticipants: number;
};

type ExperimentDesignSource = {
  id: string;
  name: string;
  hypothesis: string;
  targetPlayers: string;
  positiveSignal: string;
  negativeSignal: string;
  ambiguousSignal: string;
  evidenceKind: string;
  requiredParticipants: number;
};

type Draft = {
  name: string;
  hypothesis: string;
  targetPlayers: string;
  positiveSignal: string;
  negativeSignal: string;
  ambiguousSignal: string;
  evidenceKind: "player_behavior" | "echo";
  requiredParticipants: string;
};

type Props = {
  experiment: ExperimentDesignSource;
  busy: boolean;
  onSave: (input: ExperimentDesignInput) => Promise<boolean>;
  onCancel: () => void;
};

function draftFrom(experiment: ExperimentDesignSource): Draft {
  return {
    name: experiment.name,
    hypothesis: experiment.hypothesis,
    targetPlayers: experiment.targetPlayers,
    positiveSignal: experiment.positiveSignal,
    negativeSignal: experiment.negativeSignal,
    ambiguousSignal: experiment.ambiguousSignal,
    evidenceKind: experiment.evidenceKind === "echo" ? "echo" : "player_behavior",
    requiredParticipants: String(experiment.requiredParticipants)
  };
}

export function ExperimentDesignEditor({ experiment, busy, onSave, onCancel }: Props) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(experiment));
  const [validationError, setValidationError] = useState<string | null>(null);
  const minimum = draft.evidenceKind === "player_behavior" ? 2 : 1;

  function patch(next: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...next }));
    setValidationError(null);
  }

  function changeKind(kind: "player_behavior" | "echo") {
    const nextMinimum = kind === "player_behavior" ? 2 : 1;
    patch({
      evidenceKind: kind,
      requiredParticipants: String(Math.max(nextMinimum, Math.trunc(Number(draft.requiredParticipants) || nextMinimum)))
    });
  }

  async function submit() {
    const requiredParticipants = Math.trunc(Number(draft.requiredParticipants));
    if (!draft.name.trim()) return setValidationError("实验名称不能为空。");
    if (!draft.targetPlayers.trim()) return setValidationError("目标玩家不能为空。");
    if (!draft.hypothesis.trim()) return setValidationError("可证伪假设不能为空。");
    if (!draft.positiveSignal.trim() || !draft.negativeSignal.trim() || !draft.ambiguousSignal.trim()) {
      return setValidationError("预期行为、负面信号、模糊信号都需要填写。");
    }
    if (!Number.isFinite(requiredParticipants) || requiredParticipants < minimum) {
      return setValidationError(`样本下限至少为 ${minimum} 名不同参与者。`);
    }
    if (requiredParticipants > 100) return setValidationError("样本下限不能超过 100 人。");
    setValidationError(null);
    const saved = await onSave({
      name: draft.name.trim(),
      hypothesis: draft.hypothesis.trim(),
      targetPlayers: draft.targetPlayers.trim(),
      positiveSignal: draft.positiveSignal.trim(),
      negativeSignal: draft.negativeSignal.trim(),
      ambiguousSignal: draft.ambiguousSignal.trim(),
      evidenceKind: draft.evidenceKind,
      requiredParticipants
    });
    if (!saved) setValidationError("保存失败，请查看页面顶部的错误提示。");
  }

  return (
    <section className="experiment-design-editor" aria-label="实验设计编辑器">
      <header className="experiment-design-head">
        <div>
          <FlaskConical size={15} />
          <strong>实验设计</strong>
          <small>记录第一条观察后自动锁定，不能事后修改判定标准；要调整请新建实验。</small>
        </div>
        <span className="experiment-design-lock"><Lock size={12} />观察前可改</span>
      </header>
      <div className="experiment-design-grid">
        <label>实验名称
          <input aria-label="实验名称" maxLength={120} value={draft.name} onChange={(event) => patch({ name: event.target.value })} />
        </label>
        <label>证据类型
          <select aria-label="实验证据类型" value={draft.evidenceKind} onChange={(event) => changeKind(event.target.value as "player_behavior" | "echo")}>
            <option value="player_behavior">真人行为证据 · player_behavior</option>
            <option value="echo">回响证据 · echo</option>
          </select>
        </label>
        <label>目标玩家
          <input aria-label="目标玩家" maxLength={300} value={draft.targetPlayers} onChange={(event) => patch({ targetPlayers: event.target.value })} placeholder="谁才算有效样本；熟人与开发者如何区分" />
        </label>
        <label>样本下限（不同参与者）
          <input aria-label="样本下限" type="number" min={minimum} max={100} value={draft.requiredParticipants} onChange={(event) => patch({ requiredParticipants: event.target.value })} />
        </label>
        <label className="experiment-design-wide">可证伪假设
          <textarea aria-label="可证伪假设" rows={2} maxLength={600} value={draft.hypothesis} onChange={(event) => patch({ hypothesis: event.target.value })} placeholder="这次试玩要验证或推翻什么具体判断" />
        </label>
      </div>
      <div className="experiment-design-signals">
        <label className="positive">预期行为 · 通过信号
          <textarea aria-label="预期行为信号" rows={3} maxLength={300} value={draft.positiveSignal} onChange={(event) => patch({ positiveSignal: event.target.value })} />
        </label>
        <label className="negative">负面或阻断信号
          <textarea aria-label="负面信号" rows={3} maxLength={300} value={draft.negativeSignal} onChange={(event) => patch({ negativeSignal: event.target.value })} />
        </label>
        <label className="ambiguous">模糊信号
          <textarea aria-label="模糊信号" rows={3} maxLength={300} value={draft.ambiguousSignal} onChange={(event) => patch({ ambiguousSignal: event.target.value })} />
        </label>
      </div>
      {validationError && <p className="experiment-design-error" role="alert">{validationError}</p>}
      <div className="experiment-design-actions">
        <button type="button" className="experiment-design-save" disabled={busy} onClick={() => void submit()}><Check size={14} />{busy ? "保存中…" : "保存实验设计"}</button>
        <button type="button" className="experiment-design-cancel" disabled={busy} onClick={onCancel}><RotateCcw size={13} />取消</button>
        <small>只影响本实验，不改动推演或主线。{draft.evidenceKind === "player_behavior" ? "真人行为证据至少 2 名不同参与者。" : "回响证据来自玩家原话与复述，可直接用于 G2 回响验收。"}</small>
      </div>
    </section>
  );
}
