export function shouldOfferFirstAgent({
  canCreate,
  isLoading,
  agentsData,
  agents,
  agentsError,
  providersData,
  providers,
}: {
  canCreate: boolean;
  isLoading: boolean;
  agentsData: unknown;
  agents: readonly unknown[];
  agentsError?: unknown;
  providersData: unknown;
  providers: readonly unknown[];
}): boolean {
  return (
    canCreate &&
    !isLoading &&
    !agentsError &&
    Boolean(agentsData) &&
    agents.length === 0 &&
    Boolean(providersData) &&
    providers.length > 0
  );
}
