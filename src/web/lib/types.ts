// Response shapes of the Worker API (snake_case, straight from SQL).

export interface FundraiserSummary {
  fundraiser_id: number;
  title: string;
  created_by: string;
  created_at: string;
  ends_at: string;
  amount_raised: number;
  status: "A" | "C" | "D";
  cover_url: string | null;
  next_goal: number | null;
  top_goal: number | null;
  tags: string[];
}

export interface Milestone {
  seq_no: number;
  name: string;
  description: string;
  goal_amt: number;
  status: "F" | "R";
}

export interface Tier {
  seq_no: number;
  name: string;
  description: string;
  min_amount: number;
}

export interface StaffMember {
  user_id: number;
  role: "admin" | "staff";
  display_name: string;
  /** Only returned to the fundraiser's staff and platform admins. */
  student_id?: string;
}

export interface FundraiserDetail {
  fundraiser_id: number;
  title: string;
  description: string;
  created_by: string;
  created_at: string;
  ends_at: string;
  amount_raised: number;
  status: "A" | "C" | "D";
  supporter_count: number;
  images: { seq_no: number; url: string }[];
  tags: string[];
  milestones: Milestone[];
  tiers: Tier[];
  staff: StaffMember[];
  /** Name and email of each active 負責人, as the fundraiser's contact; null when signed out. */
  contacts: { display_name: string; email: string }[] | null;
  me: { totalDonated: number; tier: Tier | null; role: "admin" | "staff" | null } | null;
}

export interface Post {
  post_id: number;
  fundraiser_id?: number;
  fundraiser_title?: string;
  title: string;
  content: string;
  created_at: string;
  last_modified_at: string;
  creator_name: string;
  comment_count?: number;
}

export interface Comment {
  comment_id: number;
  user_id: number;
  title: string | null;
  content: string | null;
  created_at: string;
  reply_to: number | null;
  status: "A" | "D";
  last_modified_at: string;
  display_name: string;
  pfp_url: string | null;
}

export interface Me {
  id: number;
  student_id: string;
  fname: string;
  lname: string;
  display_name: string;
  email: string;
  email_verified: boolean;
  tel_no: string;
  pfp_url: string | null;
  account_balance: number;
  role: "user" | "admin";
  status: "A" | "D";
  created_at: string;
}
