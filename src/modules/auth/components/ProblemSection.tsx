export default function ProblemSection() {
  return (
    <section className="mx-auto grid max-w-5xl gap-8 px-6 py-16 md:grid-cols-2">
      <div>
        <h3 className="mb-3 text-lg font-semibold">What changed?</h3>
        <p className="text-muted-foreground">
          A pull request diff highlights the edits.
        </p>
      </div>
      <div>
        <h3 className="mb-3 text-lg font-semibold">What else matters?</h3>
        <p className="text-muted-foreground">
          When available, PRism can add related code snippets from the connected
          repository to the review.
        </p>
      </div>
    </section>
  );
}
