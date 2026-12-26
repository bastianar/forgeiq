import { apiPage, apiRequest } from '@/services/api-client';

export interface User {
  id: string;
  fullName: string;
  email: string;
  isActive: boolean;
  lastLoginAt: string | null;
  roles: { id: string; name: string }[];
  employee?: { id: string; employeeNumber: string; fullName: string } | null;
}

export interface Role {
  id: string;
  name: string;
  description: string;
  permissions: string[];
}

export interface UserInput {
  fullName: string;
  email: string;
  roleIds: string[];
  employeeId?: string | null;
}

export const fetchUsers = (params: Record<string, string | number>) =>
  apiPage<User>({ url: '/users', params });
export const fetchUser = (id: string) => apiRequest<User>({ url: `/users/${id}` });
export const createUser = (data: UserInput & { password: string }) =>
  apiRequest<User>({ method: 'POST', url: '/users', data });
export const updateUser = (id: string, data: Partial<UserInput & { isActive: boolean }>) =>
  apiRequest<User>({ method: 'PATCH', url: `/users/${id}`, data });
export const fetchRoles = () => apiRequest<Role[]>({ url: '/roles' });
export const setRolePermissions = (id: string, permissionKeys: string[]) =>
  apiRequest<Role>({ method: 'PATCH', url: `/roles/${id}/permissions`, data: { permissionKeys } });
