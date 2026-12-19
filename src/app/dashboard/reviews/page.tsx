"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/PageHeader";
import { listReviews, listReviewSkips } from "@/modules/review/actions";
import { RequestReviewForm } from "@/modules/review/components/request-review-form";
import { isActiveReview, reviewStatusLabel } from "@/modules/review/lib/status";

const skipReasons = {
  PAUSED: "Automatic reviews were paused.",
  DRAFT: "This pull request was a draft.",
  QUOTA: "This repository reached its review limit.",
};

export default function ReviewPage() {
  const [after, setAfter] = useState<string>();
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ["reviews", after],
    queryFn: () => listReviews(after ? { after } : {}),
    refetchInterval: (query) =>
      !after &&
      query.state.data?.reviews.some((review) => isActiveReview(review.status))
        ? 5000
        : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const skips = useQuery({
    queryKey: ["skipped-reviews"],
    queryFn: listReviewSkips,
  });

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <PageHeader
        title="Pull request reviews"
        description="Follow review progress and open published feedback."
      />
      <RequestReviewForm />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={isFetching || skips.isFetching}
          onClick={() => {
            void refetch();
            void skips.refetch();
          }}
        >
          Refresh
        </Button>
        {after && (
          <Button variant="ghost" onClick={() => setAfter(undefined)}>
            Latest reviews
          </Button>
        )}
      </div>
      {skips.isError && (
        <p role="alert">
          Skipped reviews could not be loaded. Refresh to try again.
        </p>
      )}
      {!!skips.data?.length && (
        <section aria-labelledby="skipped-heading" className="space-y-2">
          <h2 id="skipped-heading" className="text-lg font-semibold">
            Recently skipped
          </h2>
          <ul className="divide-y rounded-md border">
            {skips.data.map((skip) => (
              <li
                key={skip.id}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm"
              >
                {skip.prUrl ? (
                  <a
                    className="font-medium underline"
                    href={skip.prUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {skip.repository} #{skip.prNumber}
                  </a>
                ) : (
                  <span className="font-medium">
                    {skip.repository} #{skip.prNumber}
                  </span>
                )}
                <code>{skip.headSha}</code>
                <span>{skipReasons[skip.reason]} No quota used.</span>
                <time
                  className="text-muted-foreground"
                  dateTime={skip.createdAt.toISOString()}
                >
                  {formatDistanceToNow(skip.createdAt, { addSuffix: true })}
                </time>
              </li>
            ))}
          </ul>
        </section>
      )}
      {isPending && <p role="status">Loading reviews…</p>}
      {isError && (
        <p role="alert">Reviews could not be loaded. Refresh to try again.</p>
      )}
      {data?.reviews.length === 0 && (
        <p>
          {after
            ? "No older reviews are available."
            : "No reviews recorded yet. Open a pull request or push a new commit to an open pull request in a connected repository."}
        </p>
      )}
      <div className="grid gap-4">
        {data?.reviews.map((review) => (
          <Card key={review.id}>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">
                  {review.repository.name} #{review.prNumber}
                </span>
                <Badge
                  variant={
                    review.status === "FAILED" ? "destructive" : "secondary"
                  }
                >
                  {reviewStatusLabel(review.status, review.privateReview)}
                </Badge>
                {review.privateReview && (
                  <Badge variant="outline">Private pre-review</Badge>
                )}
              </div>
              <CardTitle>
                <Link
                  className="hover:underline"
                  href={`/dashboard/reviews/${review.id}`}
                >
                  {review.prTitle}
                </Link>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-3 text-sm">
              <code>{review.headSha}</code>
              <span className="text-muted-foreground">
                Updated{" "}
                {formatDistanceToNow(review.updatedAt, { addSuffix: true })}
              </span>
              {review.githubPostUrl ? (
                <a
                  className="underline"
                  href={review.githubPostUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open published review
                </a>
              ) : (
                review.prUrl && (
                  <a
                    className="underline"
                    href={review.prUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open pull request
                  </a>
                )
              )}
            </CardContent>
          </Card>
        ))}
      </div>
      {data?.next && (
        <Button
          className="self-start"
          variant="outline"
          onClick={() => setAfter(data.next ?? undefined)}
        >
          Older reviews
        </Button>
      )}
    </div>
  );
}
