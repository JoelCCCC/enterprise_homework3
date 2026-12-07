import { SkeletonGrid } from "@/components/StateViews";

export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <SkeletonGrid count={6} />
    </div>
  );
}
