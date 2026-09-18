import type { QueryClient } from "@tanstack/react-query";
import { taskService } from "@/services/task-service";

export async function preload(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.prefetchQuery({ queryKey: ["tasks", "list"], queryFn: ({ signal }) => taskService.list(signal) }),
    queryClient.prefetchQuery({ queryKey: ["tasks", "today"], queryFn: ({ signal }) => taskService.today(signal) }),
    queryClient.prefetchQuery({ queryKey: ["tasks", "completions"], queryFn: ({ signal }) => taskService.completions(signal) }),
  ]);
}
