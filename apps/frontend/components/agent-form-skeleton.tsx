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
  tools = true,
}: {
  className?: string;
  editing?: boolean;
  tools?: boolean;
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
        {tools && <ReferenceCardSkeleton />}
        <ReferenceCardSkeleton />
        <ReferenceCardSkeleton description />
        <CollapsibleSkeleton />
      </FormSkeletonSet>
      <FooterSkeleton buttons={editing ? 2 : 1} />
    </div>
  );
}
