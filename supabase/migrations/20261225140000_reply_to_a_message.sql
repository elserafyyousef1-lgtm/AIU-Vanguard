-- Answer one message of a chat: the new message remembers which one it answers.
-- The key has both columns, so an answer can only point at a message of the same conversation. When that
-- message is deleted the answer stays and only loses the quote.
alter table public.messages add column if not exists reply_to uuid;
create unique index if not exists messages_conversation_id_id on public.messages (conversation_id, id);
alter table public.messages drop constraint if exists messages_reply_same_chat;
alter table public.messages add constraint messages_reply_same_chat
  foreign key (conversation_id, reply_to) references public.messages (conversation_id, id) on delete set null (reply_to);
create index if not exists messages_reply_to on public.messages (conversation_id, reply_to) where reply_to is not null;
grant insert (reply_to) on public.messages to authenticated;
