import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { emptyFundraiser, FundraiserForm, type FundraiserInput } from "@/components/FundraiserForm";
import { Loading, PageTitle, SignInRequired } from "@/components/States";
import { post } from "@/lib/api";
import { useMe } from "@/lib/hooks";

export function FundraiserEditor() {
  const { me, isPending } = useMe();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: (v: FundraiserInput) => post<{ fundraiserId: number }>("/fundraisers", v),
    onSuccess: ({ fundraiserId }) => {
      toast.success("募資活動已建立！");
      navigate(`/fundraisers/${fundraiserId}`);
    },
  });
  if (isPending) return <Loading />;
  if (!me) return <SignInRequired />;
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle>發起募資</PageTitle>
      <FundraiserForm initial={emptyFundraiser} submitLabel="建立募資活動" pending={create.isPending} onSubmit={(v) => create.mutate(v)} />
    </div>
  );
}
