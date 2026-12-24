export const PERMISSIONS = [
  { key: 'dashboard.view', label: 'Ver visão geral', group: 'Geral' },
  { key: 'structure.view', label: 'Ver estrutura e posições', group: 'Estrutura' },
  { key: 'structure.manage', label: 'Gerenciar zonas e posições', group: 'Estrutura' },
  { key: 'products.view', label: 'Ver produtos', group: 'Produtos' },
  { key: 'products.manage', label: 'Gerenciar produtos', group: 'Produtos' },
  { key: 'receiving.manage', label: 'Receber paletes avulsos', group: 'Operação' },
  { key: 'pallets.manage', label: 'Alocar paletes e imprimir etiquetas', group: 'Operação' },
  { key: 'movements.manage', label: 'Movimentar paletes', group: 'Operação' },
  { key: 'picking.manage', label: 'Abastecer picking', group: 'Operação' },
  { key: 'map.view', label: 'Ver mapa do armazém', group: 'Análise' },
  { key: 'reports.view', label: 'Ver relatórios', group: 'Análise' },
  { key: 'labels.manage', label: 'Editar modelos de etiqueta', group: 'Sistema' },
  { key: 'users.manage', label: 'Gerenciar usuários e papéis', group: 'Sistema' },
  { key: 'settings.manage', label: 'Alterar configurações do sistema', group: 'Sistema' }
];

export const ALL_PERMISSION_KEYS = PERMISSIONS.map(p => p.key);

export function cleanPermissions(input) {
  if (!Array.isArray(input)) return [];
  const set = new Set(input.filter(k => ALL_PERMISSION_KEYS.includes(k)));
  return ALL_PERMISSION_KEYS.filter(k => set.has(k));
}

export function can(user, perm) {
  if (!user || !Array.isArray(user.permissions)) return false;
  return user.permissions.includes('*') || user.permissions.includes(perm);
}

export const ZONE_TYPES = [
  { id: 'storage', label: 'Armazenagem / pulmão' },
  { id: 'picking', label: 'Picking' },
  { id: 'receiving', label: 'Recebimento' },
  { id: 'shipping', label: 'Expedição' },
  { id: 'quarantine', label: 'Avaria / quarentena' }
];

export const LOCATION_TYPES = [
  { id: 'pallet', label: 'Porta-palete' },
  { id: 'picking', label: 'Face de picking' },
  { id: 'floor', label: 'Piso' },
  { id: 'staging', label: 'Staging / doca' },
  { id: 'dock', label: 'Doca' }
];

export const LOCATION_STATUS = [
  { id: 'active', label: 'Ativa' },
  { id: 'blocked', label: 'Bloqueada' }
];

export const DEFAULT_ROLES = [
  {
    name: 'Administrador',
    description: 'Acesso total ao sistema, incluindo usuários e papéis.',
    permissions: ['*'],
    is_system: 1
  },
  {
    name: 'Supervisor',
    description: 'Opera e configura o armazém, produtos, etiquetas e parâmetros. Não gerencia usuários.',
    permissions: [
      'dashboard.view',
      'structure.view', 'structure.manage',
      'products.view', 'products.manage',
      'receiving.manage', 'pallets.manage', 'movements.manage', 'picking.manage',
      'map.view', 'reports.view',
      'labels.manage', 'settings.manage'
    ],
    is_system: 0
  },
  {
    name: 'Operador',
    description: 'Executa recebimento, alocação, movimentação e abastecimento de picking.',
    permissions: [
      'dashboard.view',
      'structure.view',
      'products.view',
      'receiving.manage', 'pallets.manage', 'movements.manage', 'picking.manage',
      'map.view', 'reports.view'
    ],
    is_system: 0
  },
  {
    name: 'Consulta',
    description: 'Apenas visualização de estrutura, produtos, mapa e relatórios.',
    permissions: ['dashboard.view', 'structure.view', 'products.view', 'map.view', 'reports.view'],
    is_system: 0
  }
];
