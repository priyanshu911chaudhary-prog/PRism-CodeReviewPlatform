"use client";
import { useState } from "react";
const steps = [
  ["Receive", "A connected repository sends a signed pull request event."],
  ["Queue", "PRism reserves review quota and queues work for the revision."],
  [
    "Retrieve",
    "The worker can use indexed snippets for context. Without a ready index it reviews the diff alone.",
  ],
  ["Review", "The model analyzes the changes and suggests what to check."],
  ["Post", "PRism checks the current head before posting feedback on GitHub."],
];
export default function PipelineSection() {
  const [step, setStep] = useState(0);
  return (
    <section id="pipeline" className="py-16 max-w-5xl mx-auto px-6 w-full">
      <h2 className="text-3xl font-bold mb-8">From pull request to review</h2>
      <div className="flex flex-wrap gap-3">
        {steps.map(([title], i) => (
          <button
            type="button"
            key={title}
            aria-pressed={i === step}
            onClick={() => setStep(i)}
            className="rounded-lg border px-5 py-3 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            {i + 1}. {title}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="mt-6 rounded-xl border p-8 text-lg">
        {steps[step][1]}
      </p>
    </section>
  );
}
