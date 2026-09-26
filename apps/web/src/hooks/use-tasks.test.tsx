import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useTodayTasks } from "./use-tasks";

const mocks = vi.hoisted(() => ({ today: vi.fn() }));
vi.mock("@/services/task-service", () => ({ taskService: { today: mocks.today } }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

it.each(["2026-09-26T15:59:59.900Z", "2026-09-26T18:14:59.900Z"])(
  "refreshes an empty today list across local midnight at %s", async (instant) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    mocks.today.mockReset().mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    renderHook(() => useTodayTasks(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(mocks.today).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(mocks.today).toHaveBeenCalledTimes(2);
    client.clear();
  },
);
