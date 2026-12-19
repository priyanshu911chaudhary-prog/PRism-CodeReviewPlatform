import Link from "next/link";
import { notFound } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { PageHeader } from "@/components/PageHeader";
import { getReviewDetail } from "@/modules/review/actions";
import { repositoryId } from "@/modules/repository/lib/inputs";
import { isActiveReview, reviewStatusLabel } from "@/modules/review/lib/status";
import { ActiveReviewRefresh } from "@/modules/review/components/active-review-refresh";

export const instant = false;

export default async function ReviewDetailPage({
  params,
}: PageProps<"/dashboard/reviews/[reviewId]">) {
  const id = repositoryId.safeParse((await params).reviewId);
  if (!id.success) notFound();
  const detail = await getReviewDetail(id.data);
  if (!detail) notFound();
  const followUp = detail.findingFollowUp;
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <Link className="self-start text-sm underline" href="/dashboard/reviews">
        All reviews
      </Link>
      <PageHeader
        title={detail.prTitle}
        description={
          detail.repository +
          " · " +
          detail.headSha +
          " · " +
          (detail.privateReview ? "Private pre-review · " : "") +
          reviewStatusLabel(detail.status, detail.privateReview)
        }
      />
      {isActiveReview(detail.status) && <ActiveReviewRefresh />}
      {detail.githubPostUrl ? (
        <a
          href={detail.githubPostUrl}
          className="self-start underline"
          target="_blank"
          rel="noopener noreferrer"
        >
          Open published review
        </a>
      ) : (
        detail.prUrl && (
          <a
            href={detail.prUrl}
            className="self-start underline"
            target="_blank"
            rel="noopener noreferrer"
          >
            Open pull request
          </a>
        )
      )}
      {detail.status === "FAILED" && (
        <p>
          PRism could not finish this review. Check the pull request for a newer
          review or ask the workspace operator for help.
        </p>
      )}
      {detail.status === "SUPERSEDED" && (
        <p>
          A newer pull request revision replaced this review.{" "}
          {detail.newerReviewId && (
            <Link
              className="underline"
              href={`/dashboard/reviews/${detail.newerReviewId}`}
            >
              Open the newer review
            </Link>
          )}
        </p>
      )}
      {detail.markdown !== null && !detail.coverage && (
        <p className="text-sm text-muted-foreground">
          Coverage was not recorded for this review.
        </p>
      )}
      {detail.markdown !== null && (
        <div className="prose dark:prose-invert max-w-none break-words">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            disallowedElements={["img"]}
          >
            {detail.markdown}
          </ReactMarkdown>
        </div>
      )}
      {followUp && (
        <section
          className="space-y-3 rounded-lg border p-4"
          aria-labelledby="finding-follow-up"
        >
          <h2 className="font-semibold" id="finding-follow-up">
            Finding follow-up
          </h2>
          {followUp.previous ? (
            <p className="text-sm text-muted-foreground">
              {followUp.compared
                ? "Compared with "
                : "No structured findings were saved for "}
              <Link
                className="underline"
                href={`/dashboard/reviews/${followUp.previous.id}`}
              >
                earlier review {followUp.previous.headSha}
              </Link>
              .
              {followUp.compared &&
                " Earlier findings without a confirmed match still need a look."}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              This revision establishes a baseline for the next review.
            </p>
          )}
          {followUp.entries.length ? (
            <ul className="space-y-3">
              {followUp.entries.map((finding, index) => (
                <li
                  key={`${finding.file}:${finding.line}:${index}`}
                  className="space-y-1 text-sm"
                >
                  {finding.status && (
                    <p className="font-medium">{finding.status}</p>
                  )}
                  <p>{finding.explanation}</p>
                  <p className="break-all text-muted-foreground">
                    <code>
                      {finding.file}:{finding.line}
                    </code>
                    {finding.earlier && " on the earlier revision"}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">No findings met the evidence threshold.</p>
          )}
        </section>
      )}
    </div>
  );
}
