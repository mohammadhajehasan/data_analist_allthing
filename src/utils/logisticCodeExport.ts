import { LogisticOutcome } from './logisticRegression';

export type LogisticCodeLanguage = 'python' | 'javascript' | 'sklearn';

const num = (value: number): string => {
  if (!Number.isFinite(value)) return '0';
  return String(Number(value.toPrecision(12)));
};

const json = (value: unknown): string => JSON.stringify(value);

const roundList = (values: number[]): string => `[${values.map(num).join(', ')}]`;

interface CodeParts {
  features: string[];
  means: string;
  stds: string;
  coefficients: string;
  intercept: string;
  threshold: string;
  positiveLabel: string;
  negativeLabel: string;
  medians: string;
  categoryMap: string;
  sampleRow: string;
}

function buildParts(outcome: LogisticOutcome, threshold: number): CodeParts {
  const { encoder, fit } = outcome;
  const features = encoder.features.map((feature) => feature.name);
  const medians: Record<string, number> = {};
  Object.entries(encoder.numeric).forEach(([column, stats]) => {
    medians[column] = Number(stats.median.toPrecision(12));
  });
  const categoryMap: Record<string, { reference: string; levels: string[] }> = {};
  Object.keys(encoder.levels).forEach((column) => {
    categoryMap[column] = {
      reference: encoder.reference[column] ?? '',
      levels: encoder.levels[column] ?? [],
    };
  });

  // صف عيّنة: وسيط كل رقمي والمستوى المرجعي لكل فئوي
  const sample: Record<string, string | number> = {};
  encoder.columns.forEach((column) => {
    sample[column] = encoder.numeric[column]
      ? Number(encoder.numeric[column].median.toPrecision(12))
      : encoder.reference[column] ?? '';
  });

  return {
    features: features.map((feature) => json(feature)),
    means: roundList(fit.standardizer.means),
    stds: roundList(fit.standardizer.stds),
    coefficients: roundList(fit.coefficients),
    intercept: num(fit.intercept),
    threshold: num(threshold),
    positiveLabel: json(outcome.positiveLabel),
    negativeLabel: json(outcome.negativeLabel),
    medians: json(medians),
    categoryMap: json(categoryMap),
    sampleRow: json(sample),
  };
}

function pythonCode(parts: CodeParts, threshold: number, lambda: number): string {
  return `# نموذج الانحدار اللوجستي — تصدير من المنصة (تصنيف ثنائي)
# الفئة الموجبة: ${parts.positiveLabel} | الفئة السالبة: ${parts.negativeLabel}
# التطبيع z-score والعتبة وخريطة الفئات مضمّنة، لذا يطابق التنبؤ ما تراه في المنصة.
# أوزان النموذج مُقدَّرة بـ Newton/IRLS مع تنظيم L2 (λ=${lambda}) — لا حاجة لإعادة التدريب.
import math

FEATURES = [${parts.features.join(', ')}]
MEANS = ${parts.means}  # متوسطات التطبيع
STDS = ${parts.stds}  # انحرافات التطبيع
COEFFICIENTS = ${parts.coefficients}  # الأوزان على المقياس الموحّد
INTERCEPT = ${parts.intercept}
THRESHOLD = ${parts.threshold}  # العتبة المختارة للتصنيف
POSITIVE_LABEL = ${parts.positiveLabel}
NEGATIVE_LABEL = ${parts.negativeLabel}

# خريطة الفئات: المستوى المرجعي لا يُرمَّز (كل مستوياته أصفار)، وكل مستوى آخر ميزة one-hot
CATEGORY_MAP = ${parts.categoryMap}

# القيمة البديلة للقيم الرقمية الناقصة (الوسيط أثناء التدريب)
NUMERIC_MEDIANS = ${parts.medians}


def encode_row(row):
    """يحوّل صفًا خامًا (dict) إلى قيم الميزات بنفس ترتيب التدريب."""
    encoded = []
    for name in FEATURES:
        if name in NUMERIC_MEDIANS:
            raw = row.get(name)
            value = NUMERIC_MEDIANS[name] if raw is None or str(raw).strip() == "" else float(raw)
            encoded.append(value)
        else:
            column, level = name.split(" = ", 1)
            mapping = CATEGORY_MAP[column]
            raw = row.get(column)
            current = mapping["reference"] if raw is None or str(raw).strip() == "" else str(raw).strip()
            encoded.append(1.0 if current == level else 0.0)
    return encoded


def predict_proba(row):
    """احتمال الفئة الموجبة بعد التطبيع ثم الدالة اللوجستية."""
    encoded = encode_row(row)
    eta = INTERCEPT
    for value, mean, std, weight in zip(encoded, MEANS, STDS, COEFFICIENTS):
        scaled = (value - mean) / std if std != 0 else 0.0
        eta += weight * scaled
    return 1.0 / (1.0 + math.exp(-eta))


def predict(row):
    """التصنيف النهائي عند العتبة المضمّنة."""
    return POSITIVE_LABEL if predict_proba(row) >= THRESHOLD else NEGATIVE_LABEL


if __name__ == "__main__":
    sample = ${parts.sampleRow}
    probability = predict_proba(sample)
    print(f"P({POSITIVE_LABEL}) = {probability:.4f}")
    print(f"Prediction (threshold {THRESHOLD}) = {predict(sample)}")
`;
}

function javascriptCode(parts: CodeParts, threshold: number, lambda: number): string {
  return `// نموذج الانحدار اللوجستي — تصدير من المنصة (تصنيف ثنائي)
// الفئة الموجبة: ${parts.positiveLabel} | الفئة السالبة: ${parts.negativeLabel}
// التطبيع z-score والعتبة وخريطة الفئات مضمّنة ليتطابق التنبؤ مع المنصة.
// أوزان Newton/IRLS مع تنظيم L2 (λ=${lambda}) — لا إعادة تدريب.
const FEATURES = [${parts.features.join(', ')}];
const MEANS = ${parts.means};
const STDS = ${parts.stds};
const COEFFICIENTS = ${parts.coefficients};
const INTERCEPT = ${parts.intercept};
const THRESHOLD = ${parts.threshold};
const POSITIVE_LABEL = ${parts.positiveLabel};
const NEGATIVE_LABEL = ${parts.negativeLabel};

// القيمة البديلة للقيم الرقمية الناقصة (الوسيط أثناء التدريب)
const NUMERIC_MEDIANS = ${parts.medians};
// خريطة الفئات: المستوى المرجعي لا يُرمَّز، وكل مستوى آخر ميزة one-hot
const CATEGORY_MAP = ${parts.categoryMap};

const isBlank = (value) => value === null || value === undefined || String(value).trim() === '';

function encodeRow(row) {
  return FEATURES.map((name) => {
    if (Object.prototype.hasOwnProperty.call(NUMERIC_MEDIANS, name)) {
      const raw = row[name];
      return isBlank(raw) ? NUMERIC_MEDIANS[name] : Number(raw);
    }
    const separator = name.indexOf(' = ');
    const column = name.slice(0, separator);
    const level = name.slice(separator + 3);
    const mapping = CATEGORY_MAP[column];
    const current = isBlank(row[column]) ? mapping.reference : String(row[column]).trim();
    return current === level ? 1 : 0;
  });
}

function predictProba(row) {
  const encoded = encodeRow(row);
  let eta = INTERCEPT;
  for (let i = 0; i < FEATURES.length; i += 1) {
    const scaled = STDS[i] !== 0 ? (encoded[i] - MEANS[i]) / STDS[i] : 0;
    eta += COEFFICIENTS[i] * scaled;
  }
  return 1 / (1 + Math.exp(-eta));
}

function predict(row) {
  return predictProba(row) >= THRESHOLD ? POSITIVE_LABEL : NEGATIVE_LABEL;
}

// مثال
const sample = ${parts.sampleRow};
const probability = predictProba(sample);
console.log(\`P(\${POSITIVE_LABEL}) = \${probability.toFixed(4)}\`);
console.log(\`Prediction (threshold \${THRESHOLD}) = \${predict(sample)}\`);
`;
}

function sklearnCode(parts: CodeParts, threshold: number, lambda: number): string {
  return `# إعادة إنتاج نموذج الانحدار اللوجستي بـ scikit-learn
# الفئة الموجبة: ${parts.positiveLabel} | الفئة السالبة: ${parts.negativeLabel}
# الأوزان مُقدَّرة مسبقًا (Newton/IRLS، تنظيم L2 λ=${lambda}) وتُحقن في LogisticRegression.
# مهم: المعاملات مضبوطة على المقياس الموحّد، لذا نطبّع المدخلات بـ MEANS/STDS قبل predict_proba.
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

FEATURES = [${parts.features.join(', ')}]
MEANS = np.array(${parts.means})
STDS = np.array(${parts.stds})
COEFFICIENTS = np.array(${parts.coefficients})
INTERCEPT = ${parts.intercept}
THRESHOLD = ${parts.threshold}
POSITIVE_LABEL = ${parts.positiveLabel}
NEGATIVE_LABEL = ${parts.negativeLabel}

CATEGORY_MAP = ${parts.categoryMap}
NUMERIC_MEDIANS = ${parts.medians}


def encode_frame(df):
    """يحوّل DataFrame خامًا إلى مصفوفة ميزات بنفس ترميز التدريب."""
    columns = []
    for name in FEATURES:
        if name in NUMERIC_MEDIANS:
            series = pd.to_numeric(df[name], errors="coerce").fillna(NUMERIC_MEDIANS[name])
            columns.append(series.to_numpy(dtype=float))
        else:
            column, level = name.split(" = ", 1)
            mapping = CATEGORY_MAP[column]
            raw = df[column].astype("string").str.strip()
            current = raw.fillna(mapping["reference"]).replace("", mapping["reference"])
            columns.append((current == level).to_numpy(dtype=float))
    return np.column_stack(columns)


def standardize(X):
    safe_stds = np.where(STDS == 0, 1.0, STDS)
    return (X - MEANS) / safe_stds


# نموذج scikit-learn مُهيّأ بمعاملات المنصة (بدون إعادة تدريب)
model = LogisticRegression()
model.classes_ = np.array([0, 1])
model.coef_ = COEFFICIENTS.reshape(1, -1)
model.intercept_ = np.array([INTERCEPT])


def predict_proba(df):
    """احتمال الفئة الموجبة لكل صف في DataFrame."""
    return model.predict_proba(standardize(encode_frame(df)))[:, 1]


def predict(df):
    """التصنيف النهائي عند العتبة المضمّنة."""
    probabilities = predict_proba(df)
    return np.where(probabilities >= THRESHOLD, POSITIVE_LABEL, NEGATIVE_LABEL)


if __name__ == "__main__":
    sample = pd.DataFrame([${parts.sampleRow}])
    probability = predict_proba(sample)[0]
    print(f"P({POSITIVE_LABEL}) = {probability:.4f}")
    print(f"Prediction (threshold {THRESHOLD}) = {predict(sample)[0]}")
`;
}

/** يبني كود النموذج بلغة مختارة، مع التطبيع والعتبة وخريطة الفئات. */
export function buildLogisticCode(
  outcome: LogisticOutcome,
  language: LogisticCodeLanguage,
  threshold: number,
): string {
  const parts = buildParts(outcome, threshold);
  if (language === 'javascript') return javascriptCode(parts, threshold, outcome.lambda);
  if (language === 'sklearn') return sklearnCode(parts, threshold, outcome.lambda);
  return pythonCode(parts, threshold, outcome.lambda);
}
