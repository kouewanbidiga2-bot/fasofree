import { createHash } from 'node:crypto';

// Empreintes des anciens secrets publiés, utilisées uniquement pour les refuser.
const retired = new Set([
  '5783fe233fe1030187f2b8575bae1ae3e3181cf099dcdf935a63704e9e4b6b5a',
  'b9d13aa87da8c4ce42907cbaecfcfb0acbcd76ad74a070bc332f33e9ca77ffb2'
]);

export function isRetiredAdminPassword(value: string): boolean {
  return retired.has(createHash('sha256').update(value, 'utf8').digest('hex'));
}
