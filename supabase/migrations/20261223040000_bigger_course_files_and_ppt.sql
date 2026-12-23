-- Course files: up to 50 MB each (the most the Supabase free plan allows) and every PowerPoint kind,
-- the old .ppt included. Picture buckets only take pictures.
update storage.buckets set
  file_size_limit = 52428800,
  allowed_mime_types = array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',   -- .pptx
    'application/vnd.openxmlformats-officedocument.presentationml.slideshow',      -- .ppsx
    'application/vnd.ms-powerpoint']                                               -- .ppt / .pps
where id = 'course-materials';
update storage.buckets set allowed_mime_types = array['image/*'] where id in ('avatars', 'post-images');
