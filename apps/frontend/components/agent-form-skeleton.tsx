import {
  AvatarSkeleton,
  CollapsibleSkeleton,
  FieldSkeleton,
  FooterSkeleton,
  FormSkeletonGroup,
  FormSkeletonSet,
  ReferenceCardSkeleton,
  TextareaSkeleton,
} from "@/components/form-skeleton";

export function AgentFormSkeleton({
  className,
  editing = false,
}: {
  className?: string;
  editing?: boolean;
}) {
  return (
    <div className={className}>
      <FormSkeletonSet>
        <AvatarSkeleton />
        <FormSkeletonGroup>
          <FieldSkeleton />
          <TextareaSkeleton counter />
          <TextareaSkeleton
            heightClassName={editing ? "h-52" : "h-16"}
            description={2}
          />
          <FieldSkeleton />
        </FormSkeletonGroup>
        <ReferenceCardSkeleton />
        <ReferenceCardSkeleton />
        <ReferenceCardSkeleton description />
        <CollapsibleSkeleton />
      </FormSkeletonSet>
      <FooterSkeleton buttons={editing ? 2 : 1} />
    </div>
  );
}
