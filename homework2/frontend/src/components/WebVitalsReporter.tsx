"use client";

import { useReportWebVitals } from "next/web-vitals";

export function WebVitalsReporter() {
  useReportWebVitals((metric) => {
    if (process.env.NODE_ENV === "development") {
      const budget =
        metric.name === "LCP"
          ? 2500
          : metric.name === "INP"
            ? 200
            : metric.name === "CLS"
              ? 0.1
              : null;
      if (budget !== null && metric.value > budget) {
        console.warn(`[WebVitals] ${metric.name} exceeded budget: ${metric.value} > ${budget}`);
      }
    }
  });

  return null;
}
