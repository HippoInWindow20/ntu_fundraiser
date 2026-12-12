import "./index.css";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Layout } from "@/components/Layout";
import { Home } from "@/pages/Home";
import { FundraiserPage } from "@/pages/FundraiserPage";
import { PostPage } from "@/pages/PostPage";
import { FundraiserEditor } from "@/pages/FundraiserEditor";
import { ManageFundraiser } from "@/pages/ManageFundraiser";
import { Wallet } from "@/pages/Wallet";
import { MyDonations } from "@/pages/MyDonations";
import { MyFundraisers } from "@/pages/MyFundraisers";
import { Account } from "@/pages/Account";
import { SignIn, SignUp } from "@/pages/Auth";
import { NotFound } from "@/pages/NotFound";
import { Terms } from "@/pages/Terms";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5_000 } },
  // Every failed mutation shows the server's message.
  mutationCache: new MutationCache({ onError: (err) => toast.error(err.message) }),
});

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: "/", element: <Home /> },
      { path: "/fundraisers/new", element: <FundraiserEditor /> },
      { path: "/fundraisers/:id", element: <FundraiserPage /> },
      { path: "/fundraisers/:id/manage", element: <ManageFundraiser /> },
      { path: "/posts/:id", element: <PostPage /> },
      { path: "/wallet", element: <Wallet /> },
      { path: "/me/donations", element: <MyDonations /> },
      { path: "/me/fundraisers", element: <MyFundraisers /> },
      { path: "/account", element: <Account /> },
      { path: "/sign-in", element: <SignIn /> },
      { path: "/sign-up", element: <SignUp /> },
      // Passwords are gone; links in older set-password mails land on sign-in.
      { path: "/forgot-password", element: <Navigate to="/sign-in" replace /> },
      { path: "/set-password", element: <Navigate to="/sign-in" replace /> },
      // Recharts is only needed here, so the admin dashboard is split into its own chunk.
      { path: "/admin", lazy: () => import("@/pages/admin/Admin").then((m) => ({ Component: m.Admin })) },
      { path: "/terms", element: <Terms /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster richColors position="top-center" />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
