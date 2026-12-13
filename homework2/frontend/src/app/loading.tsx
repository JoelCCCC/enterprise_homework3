import { SkeletonCards, SkeletonTable } from "@/components/StateViews";

export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <SkeletonCards count={4} />
      <SkeletonTable rows={6} cols={5} />
    </div>
  );
}
