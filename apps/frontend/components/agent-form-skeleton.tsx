import {
  AvatarSkeleton,
  CollapsibleSkeleton,
  FieldSkeleton,
  FooterSkeleton,
  FormSkeletonGroup,
  FormSkeletonSet,
  ReferenceCardSkeleton,
  SwitchRowSkeleton,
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
          <TextareaSkeleton expandable={false} counter description={[4, 2]} />
          <TextareaSkeleton
            heightClassName={editing ? "h-52" : "h-16"}
            description={[3, 2]}
          />
          <FieldSkeleton />
        </FormSkeletonGroup>
        <ReferenceCardSkeleton>
          <SwitchRowSkeleton description={[2, 1]} />
        </ReferenceCardSkeleton>
        <ReferenceCardSkeleton />
        <ReferenceCardSkeleton description />
        <CollapsibleSkeleton />
      </FormSkeletonSet>
      <FooterSkeleton />
    </div>
  );
}
