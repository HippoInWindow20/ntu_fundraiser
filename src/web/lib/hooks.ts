import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { useSession } from "./auth-client";
import type { Me } from "./types";

/** The signed-in user's profile and live balance (null when signed out). */
export function useMe() {
  const { data: session, isPending } = useSession();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<Me>("/me"),
    enabled: !!session,
    refetchInterval: 10_000,
  });
  return { me: session ? (me.data ?? null) : null, isPending: isPending || (!!session && me.isPending) };
}
