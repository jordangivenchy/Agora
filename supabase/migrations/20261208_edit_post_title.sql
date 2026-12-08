-- Editing a post changes every field you filled in when you wrote it:
-- the title, the text, the picture and the tag (Jordan, 2026-12-08: the
-- editor should show everything you wrote, and you should be able to
-- edit all of it). Still the author only, and still the one way in: the
-- table has no update policy. The table's own checks still hold (title
-- 1-200 characters, image_url up to 500), the clean-text trigger runs on
-- update too (20260914_clean_text), and so does the tag check that the
-- tag belongs to the post's community (20260835_communities_v2).
--
-- Every new argument defaults to null, meaning "leave it as it is", so a
-- caller that sends only the text works as before:
--   p_title      null keeps the title
--   p_image_url  null keeps the picture, '' removes it, a URL replaces it
--   p_tag        null keeps the tag, '' clears it, an id sets it
-- A repost's title is its original's and its picture is the original's,
-- so for a repost only the text (your take) changes.

drop function if exists public.edit_post(uuid, text);

create or replace function public.edit_post(
  p_post uuid,
  p_body text,
  p_title text default null,
  p_image_url text default null,
  p_tag text default null
)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v timestamptz;
  t text := nullif(btrim(p_title), '');
begin
  if auth.uid() is null then raise exception 'sign in to edit' using errcode = '42501'; end if;
  if public.is_suspended(auth.uid()) then raise exception 'suspended accounts cannot edit' using errcode = '42501'; end if;
  if p_body is null or length(p_body) > 10000 then raise exception 'the post is too long'; end if;
  if p_title is not null and t is null then raise exception 'a post needs a title'; end if;
  if char_length(t) > 200 then raise exception 'the title is too long'; end if;

  update public.community_posts
    set body = p_body,
        title = case when t is null or is_repost then title else t end,
        image_url = case
          when p_image_url is null or is_repost then image_url
          else nullif(btrim(p_image_url), '') end,
        tag_id = case
          when p_tag is null or is_repost then tag_id
          else nullif(btrim(p_tag), '')::uuid end,
        edited_at = now()
    where id = p_post and author_id = auth.uid()
    returning edited_at into v;
  if not found then raise exception 'only the author can edit a post' using errcode = '42501'; end if;
  return v;
end $$;

revoke all on function public.edit_post(uuid, text, text, text, text) from public, anon;
grant execute on function public.edit_post(uuid, text, text, text, text) to authenticated;
