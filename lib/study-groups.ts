export const groupActions = ["create", "join", "rotate", "claim", "release", "explain", "review", "ask", "help-note", "accept", "seen"] as const;
export type GroupAction = typeof groupActions[number];
export type GroupInput = Record<string, string | number>;
export type GroupMember = { id: string; name: string; owner: boolean; points: number };
export type GroupNote = { id: string; author: string; text: string; createdAt: string };
export type GroupReview = GroupNote & { revision: number; verdict: "clear" | "gap"; source: string };
export type GroupClaim = { concept: string; author: string; explanation: string | null; revision: number; reviews: GroupReview[] };
export type GroupHelp = { id: string; concept: string; author: string; question: string; accepted: string | null; notes: GroupNote[] };
export type GroupNotification = { id: string; kind: "review" | "ask" | "help-note" | "accept" | "duel-invite" | "duel-result"; reference: string; createdAt: string; seen: boolean };
export type InboxNotification = GroupNotification & { group: string; groupName: string };
export type StudyInbox = { viewer: string; unread: number; items: InboxNotification[] };
export const studyInboxPath = "/community?view=inbox";
export const studyInboxChanged = "feynman-study-inbox-changed";
export const studyNotificationLabels: Record<GroupNotification["kind"], string> = {
  review: "你的讲解收到审阅", ask: "小组有新的红灯求助", "help-note": "你的求助收到漂流笔记", accept: "你的漂流笔记已被采纳",
  "duel-invite": "你收到学生擂台邀请", "duel-result": "你的擂台挑战已结算",
};

export function studyNotificationHref(item: InboxNotification) {
  const params = new URLSearchParams({ group: item.group });
  if (item.kind === "review") params.set("concept", item.reference);
  else {
    params.set("view", item.kind === "duel-invite" || item.kind === "duel-result" ? "arena" : "help");
    params.set("reference", item.reference);
  }
  return "/community?" + params;
}

export type Group = {
  id: string; name: string; viewer: string; invite: string | null;
  members: GroupMember[]; claims: GroupClaim[]; help: GroupHelp[]; notifications: GroupNotification[];
};
export type GroupResponse = { groups: { id: string; name: string; owner: boolean }[]; group: Group | null };

export function memberName(group: Group, id: string) {
  return group.members.find(member => member.id === id)?.name ?? "小组成员";
}
