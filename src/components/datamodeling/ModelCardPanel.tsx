/**
 * بطاقة النموذج — سجل حوكمة صغير يحوّل النمذجة من تجربة إلى أصل موثوق.
 *
 * كل بطاقة تقول: أي بيانات، أي هدف، ما المقاييس، من يملكها، ولأي قرار تصلح.
 * تُحفظ في هذا المتصفح (localStorage) — لا تُرسل إلى الخادم، ولا تحتوي صفوفًا.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Plus, Trash2, Save } from 'lucide-react';
import { useApp } from '../../context/AppContext';

const STORAGE_KEY = 'carbon_model_cards_v1';

export interface ModelCard {
  id: string;
  name: string;
  datasetId: string;
  datasetName: string;
  target: string;
  features: string;
  metrics: string;
  owner: string;
  purpose: string;
  createdAt: string;
}

function readCards(): ModelCard[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const ModelCardPanel: React.FC = () => {
  const { language, activeDataset, modelingResult } = useApp();
  const isAr = language === 'ar';

  const [cards, setCards] = useState<ModelCard[]>([]);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [features, setFeatures] = useState('');
  const [metrics, setMetrics] = useState('');
  const [owner, setOwner] = useState('');
  const [purpose, setPurpose] = useState('');

  useEffect(() => {
    setCards(readCards());
  }, []);

  // تعبئة مسبقة من النموذج المحسوب حاليًا: أقل كتابة، وأقل خطأ.
  useEffect(() => {
    if (!modelingResult) return;
    setMetrics((prev) => prev || [
      modelingResult.equation ? `equation: ${modelingResult.equation}` : '',
      typeof modelingResult.r2 === 'number' ? `R²: ${Number(modelingResult.r2).toFixed(4)}` : '',
      typeof modelingResult.mse === 'number' ? `MSE: ${Number(modelingResult.mse).toFixed(3)}` : '',
    ].filter(Boolean).join(' · '));
  }, [modelingResult]);

  const datasetName = activeDataset?.name || '';

  const canSave = useMemo(() => name.trim().length > 0 && datasetName.length > 0, [name, datasetName]);

  const persist = (next: ModelCard[]) => {
    setCards(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* وضع خاص: تبقى البطاقة لهذه الجلسة فقط */
    }
  };

  const saveCard = () => {
    if (!canSave) return;
    const card: ModelCard = {
      id: `card-${Date.now()}`,
      name: name.trim(),
      datasetId: activeDataset?.id || '',
      datasetName,
      target: target.trim(),
      features: features.trim(),
      metrics: metrics.trim(),
      owner: owner.trim(),
      purpose: purpose.trim(),
      createdAt: new Date().toISOString(),
    };
    persist([card, ...cards]);
    setName('');
    setTarget('');
    setFeatures('');
    setMetrics('');
    setOwner('');
    setPurpose('');
  };

  const removeCard = (id: string) => persist(cards.filter((card) => card.id !== id));

  return (
    <div className="space-y-4 bg-[var(--cds-layer-01)] border border-[var(--cds-border-subtle)] p-4">
      <div className="flex items-center justify-between border-b border-[var(--cds-border-subtle)] pb-3">
        <h3 className="text-sm font-bold text-[var(--cds-text-01)] flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-[#33b1ff]" />
          {isAr ? 'بطاقات حوكمة النماذج' : 'Model Governance Cards'}
        </h3>
        <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
          {isAr ? `${cards.length} بطاقة · محلية في هذا المتصفح` : `${cards.length} card(s) · stored in this browser`}
        </span>
      </div>

      <p className="text-[11px] text-[var(--cds-text-02)] leading-relaxed">
        {isAr
          ? 'سجّل لكل نموذج: بياناته، عمود الهدف، مقاييسه، مالكه، والغرض الذي يخدمه. هذا ما يجعل النموذج قابلًا للمراجعة بعد شهور.'
          : 'Record for each model: its data, target column, metrics, owner and the decision it serves. This is what makes a model reviewable months later.'}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={isAr ? 'اسم النموذج *' : 'Model name *'}
          className="carbon-input text-xs"
        />
        <input
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          placeholder={isAr ? 'عمود الهدف' : 'Target column'}
          className="carbon-input text-xs"
        />
        <input
          value={features}
          onChange={(event) => setFeatures(event.target.value)}
          placeholder={isAr ? 'الحقول المستخدمة' : 'Input features'}
          className="carbon-input text-xs"
        />
        <input
          value={metrics}
          onChange={(event) => setMetrics(event.target.value)}
          placeholder={isAr ? 'المقاييس (R², MSE…)' : 'Metrics (R², MSE…)'}
          className="carbon-input text-xs"
        />
        <input
          value={owner}
          onChange={(event) => setOwner(event.target.value)}
          placeholder={isAr ? 'المالك / المسؤول' : 'Owner'}
          className="carbon-input text-xs"
        />
        <input
          value={purpose}
          onChange={(event) => setPurpose(event.target.value)}
          placeholder={isAr ? 'القرار الذي يخدمه' : 'Decision it serves'}
          className="carbon-input text-xs"
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] font-mono text-[var(--cds-text-03)]">
          {isAr ? `المجموعة: ${datasetName || 'لا توجد مجموعة نشطة'}` : `Dataset: ${datasetName || 'none active'}`}
        </span>
        <button
          onClick={saveCard}
          disabled={!canSave}
          className="carbon-btn-primary text-xs font-semibold flex items-center gap-2 disabled:opacity-40"
          title={!datasetName ? (isAr ? 'اختر مجموعة نشطة أولًا' : 'Choose an active dataset first') : undefined}
        >
          <Save className="w-3.5 h-3.5" />
          <span>{isAr ? 'حفظ البطاقة' : 'Save card'}</span>
        </button>
      </div>

      {cards.length > 0 && (
        <div className="space-y-2">
          {cards.map((card) => (
            <div key={card.id} className="bg-[var(--cds-layer-02)] border border-[var(--cds-border-subtle)] p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-[var(--cds-text-01)]">{card.name}</span>
                    <span className="carbon-tag-blue text-[9px] font-mono">{card.datasetName}</span>
                    {card.owner && <span className="text-[10px] font-mono text-[var(--cds-text-03)]">· {card.owner}</span>}
                  </div>
                  <p className="text-[11px] text-[var(--cds-text-02)] mt-1 line-clamp-2">
                    {[card.target && `target: ${card.target}`, card.features && `inputs: ${card.features}`, card.metrics]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </p>
                  {card.purpose && (
                    <p className="text-[11px] text-[var(--cds-text-03)] mt-0.5 line-clamp-2">{card.purpose}</p>
                  )}
                </div>
                <button
                  onClick={() => removeCard(card.id)}
                  className="text-[var(--cds-text-03)] hover:text-[#ff8389] shrink-0"
                  title={isAr ? 'حذف البطاقة' : 'Delete card'}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="text-[9px] font-mono text-[var(--cds-text-03)] mt-2">
                {new Date(card.createdAt).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      )}

      {cards.length === 0 && (
        <div className="text-[11px] font-mono text-[var(--cds-text-03)] border border-dashed border-[var(--cds-border-subtle)] px-3 py-3 flex items-center gap-2">
          <Plus className="w-3.5 h-3.5" />
          {isAr ? 'لا توجد بطاقات بعد — أنشئ أول بطاقة من الحقول أعلاه.' : 'No cards yet — create the first one from the fields above.'}
        </div>
      )}
    </div>
  );
};
