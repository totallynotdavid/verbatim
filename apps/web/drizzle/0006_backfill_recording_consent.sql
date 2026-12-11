-- Custom SQL migration file, put your code below! --
UPDATE `users` SET `recording_consent` = 'yes' WHERE `standing_consent` = 1;
