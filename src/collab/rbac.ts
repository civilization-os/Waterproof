import type { WorkspaceRole } from '../core/types'

/**
 * 项目组四级角色权限（RBAC）统一判定表，由 Host 服务端强制校验并供前端视图复用。
 */
export function canDirectWrite(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin'
}

export function canApproveJoin(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin'
}

export function canReviewChangeRequests(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin'
}

export function canSubmitContentCr(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'member'
}

export function canSubmitQualityFeedback(_role: WorkspaceRole): boolean {
  return true
}

export function canManageNetworkSettings(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin'
}

export function canDeleteWorkspace(role: WorkspaceRole): boolean {
  return role === 'owner'
}

/**
 * 角色调整规则：
 * - Owner 可将任意非 Owner 成员在 admin / member / viewer 间自由切换
 * - Admin 仅可将非管理成员在 member / viewer 间切换（不可提拔或降级 Admin/Owner）
 */
export function canChangeMemberRole(
  actorRole: WorkspaceRole,
  targetCurrentRole: WorkspaceRole,
  nextRole: WorkspaceRole
): boolean {
  if (targetCurrentRole === 'owner' || nextRole === 'owner') return false
  if (actorRole === 'owner') return true
  if (actorRole === 'admin') {
    return (
      targetCurrentRole !== 'admin' &&
      (nextRole === 'member' || nextRole === 'viewer')
    )
  }
  return false
}

export function canRemoveMember(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole
): boolean {
  if (targetRole === 'owner') return false
  if (actorRole === 'owner') return true
  if (actorRole === 'admin') {
    return targetRole === 'member' || targetRole === 'viewer'
  }
  return false
}
