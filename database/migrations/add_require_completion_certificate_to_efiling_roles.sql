-- Allow admin to choose which e-filing roles must attach a work completion
-- certificate before marking a file forward.

ALTER TABLE public.efiling_roles
    ADD COLUMN IF NOT EXISTS require_completion_certificate bool DEFAULT false NOT NULL;

COMMENT ON COLUMN public.efiling_roles.require_completion_certificate IS
    'When true, users with this role cannot mark a work-related file forward until each linked work request has a completion certificate.';

-- Keep the previous hardcoded DIR_CIA rule until admin changes it.
UPDATE public.efiling_roles
SET require_completion_certificate = true,
    updated_at = CURRENT_TIMESTAMP
WHERE UPPER(code) = 'DIR_CIA';
