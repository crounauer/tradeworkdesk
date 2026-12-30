import { getListApprovalRequestsQueryKey, useListApprovalRequests, type ApprovalRequest } from "@workspace/api-client-react";

const PARAMS = { status: "pending" } as const;

/** Requests waiting for a decision. Rechecked when the user returns to the tab, usually from their assistant. */
export function usePendingApprovals(enabled: boolean): ApprovalRequest[] {
  const { data } = useListApprovalRequests(PARAMS, {
    query: { queryKey: getListApprovalRequestsQueryKey(PARAMS), enabled, staleTime: 10_000, retry: false },
  });
  return enabled ? data?.requests ?? [] : [];
}
