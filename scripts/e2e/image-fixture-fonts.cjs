module.exports = new Proxy({}, {get(_target, url) {
  if (typeof url !== 'string') return undefined;
  const family = new URL(url).searchParams.get('family')?.split(':')[0];
  if (family !== 'Roboto' && family !== 'Poppins') return undefined;
  return `@font-face { font-family: '${family}'; font-style: normal; font-weight: 100 900; src: local('Arial'); }`;
}});
