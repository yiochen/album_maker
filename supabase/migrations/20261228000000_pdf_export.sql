-- Exports can be a PDF file with all pages, instead of a ZIP file with an image of each.
alter table public.export_jobs
    drop constraint export_jobs_format_check,
    add constraint export_jobs_format_check check (format in ('jpeg', 'png', 'pdf'));
