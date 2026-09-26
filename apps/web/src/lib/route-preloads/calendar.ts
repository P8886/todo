import type { QueryClient } from "@tanstack/react-query";
import {
  subscriptionCalendarQueryOptions,
  subscriptionFacetsQueryOptions,
} from "@/hooks/use-subscriptions";
import { getSubscriptionCalendarRange } from "@/modules/subscriptions/domain/subscription-calendar-range";
import { taskService } from "@/services/task-service";

export async function preload(queryClient: QueryClient): Promise<void> {
  const { from, to } = getSubscriptionCalendarRange(new Date());
  await Promise.all([
    queryClient.prefetchQuery(subscriptionCalendarQueryOptions(from, to)),
    queryClient.prefetchQuery(subscriptionFacetsQueryOptions()),
    queryClient.prefetchQuery({ queryKey: ["tasks", "list"], queryFn: ({ signal }) => taskService.list(signal) }),
    queryClient.prefetchQuery({ queryKey: ["tasks", "completions"], queryFn: ({ signal }) => taskService.completions(signal) }),
  ]);
}
