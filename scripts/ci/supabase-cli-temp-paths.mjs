export const marker = 'supabase/.temp/postgres-version';
export const cachePaths = ['supabase/.temp', 'supabase/supabase/.temp'].flatMap(directory =>
  ['cli-latest', 'gotrue-version', 'linked-project.json', 'pooler-url', 'postgres-version', 'project-ref',
    'rest-version', 'storage-migration', 'storage-version'].map(name => directory + '/' + name))
  .filter(path => path !== marker);
