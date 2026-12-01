import { useCallback, useEffect, useState } from "react";
import {
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import {
  AdminPermissionKey,
  AdminRoleRecord,
  AdminUserSession,
  PermissionDefinition,
  StaffUserRecord,
  createRole,
  createStaffUser,
  deleteRole,
  deleteStaffUser,
  getRbacPermissions,
  getRoles,
  getStaffUsers,
  updateRole,
  updateStaffUser,
} from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";

export default function UsersAndRolesPage({ currentUser }: { currentUser?: AdminUserSession }) {
  const { toast } = useToast();

  const [permissions, setPermissions] = useState<PermissionDefinition[]>([]);
  const [roles, setRoles] = useState<AdminRoleRecord[]>([]);
  const [users, setUsers] = useState<StaffUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Role modal state
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<AdminRoleRecord | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleDesc, setRoleDesc] = useState("");
  const [rolePerms, setRolePerms] = useState<AdminPermissionKey[]>([]);

  // User modal state
  const [userDialogOpen, setUserDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<StaffUserRecord | null>(null);
  const [userName, setUserName] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [userPassword, setUserPassword] = useState("");
  const [userRoleId, setUserRoleId] = useState<string>("");
  const [userActive, setUserActive] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [permRes, roleRes, userRes] = await Promise.all([
        getRbacPermissions(),
        getRoles(),
        getStaffUsers(),
      ]);
      setPermissions(permRes.permissions);
      setRoles(roleRes.roles);
      setUsers(userRes.users);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Failed to load users & roles",
        description: err.message,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCreateRole = () => {
    setEditingRole(null);
    setRoleName("");
    setRoleDesc("");
    setRolePerms(["overview", "orders"]);
    setRoleDialogOpen(true);
  };

  const openEditRole = (role: AdminRoleRecord) => {
    setEditingRole(role);
    setRoleName(role.name);
    setRoleDesc(role.description || "");
    setRolePerms(role.permissions || []);
    setRoleDialogOpen(true);
  };

  const toggleRolePermission = (key: AdminPermissionKey) => {
    setRolePerms((prev) =>
      prev.includes(key) ? prev.filter((p) => p !== key) : [...prev, key],
    );
  };

  const handleSaveRole = async () => {
    setSaving(true);
    try {
      if (editingRole) {
        await updateRole(editingRole.id, {
          name: roleName.trim(),
          description: roleDesc.trim() || null,
          permissions: rolePerms,
        });
        toast({ title: "Role updated", description: `"${roleName.trim()}" permissions saved.` });
      } else {
        await createRole({
          name: roleName.trim(),
          description: roleDesc.trim() || null,
          permissions: rolePerms,
        });
        toast({ title: "Role created", description: `"${roleName.trim()}" is ready to assign.` });
      }
      setRoleDialogOpen(false);
      await loadAll();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Could not save role", description: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRole = async (role: AdminRoleRecord) => {
    try {
      await deleteRole(role.id);
      toast({ title: "Role deleted", description: role.name });
      await loadAll();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Cannot delete role", description: err.message });
    }
  };

  const openCreateUser = () => {
    setEditingUser(null);
    setUserName("");
    setUserEmail("");
    setUserPassword("");
    const defaultRole = roles.find((r) => !r.isSystem) || roles[0];
    setUserRoleId(defaultRole ? String(defaultRole.id) : "");
    setUserActive(true);
    setUserDialogOpen(true);
  };

  const openEditUser = (user: StaffUserRecord) => {
    setEditingUser(user);
    setUserName(user.name === user.email ? "" : user.name);
    setUserEmail(user.email);
    setUserPassword("");
    setUserRoleId(user.roleId ? String(user.roleId) : "");
    setUserActive(user.isActive);
    setUserDialogOpen(true);
  };

  const handleSaveUser = async () => {
    setSaving(true);
    try {
      const parsedRoleId = Number(userRoleId);
      if (editingUser) {
        await updateStaffUser(editingUser.id, {
          name: userName.trim(),
          email: userEmail.trim(),
          ...(userPassword ? { password: userPassword } : {}),
          roleId: parsedRoleId,
          isActive: userActive,
        });
        toast({ title: "User updated", description: userEmail.trim() });
      } else {
        await createStaffUser({
          name: userName.trim(),
          email: userEmail.trim(),
          password: userPassword,
          roleId: parsedRoleId,
          isActive: userActive,
        });
        toast({ title: "User created", description: `${userEmail.trim()} can now log in.` });
      }
      setUserDialogOpen(false);
      await loadAll();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Could not save user", description: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickToggleActive = async (user: StaffUserRecord, nextActive: boolean) => {
    try {
      await updateStaffUser(user.id, { isActive: nextActive });
      toast({
        title: nextActive ? "User enabled" : "User suspended",
        description: user.email,
      });
      await loadAll();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Action blocked", description: err.message });
    }
  };

  const handleDeleteUser = async (user: StaffUserRecord) => {
    try {
      await deleteStaffUser(user.id);
      toast({ title: "User deleted", description: user.email });
      await loadAll();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Cannot delete user", description: err.message });
    }
  };

  const permissionLabel = (key: string) =>
    permissions.find((p) => p.key === key)?.label || key;

  return (
    <div className="space-y-8 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-serif text-2xl font-bold tracking-tight text-foreground">
            Users &amp; Roles
          </h2>
          <p className="text-sm text-muted-foreground">
            Create staff accounts and control exactly which `/admin` panels and APIs each role can
            open.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={openCreateRole} disabled={loading}>
            <Plus className="mr-1.5 h-4 w-4" />
            New Role
          </Button>
          <Button size="sm" onClick={openCreateUser} disabled={loading || roles.length === 0}>
            <UserPlus className="mr-1.5 h-4 w-4" />
            New User
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : (
        <>
          {/* Roles Section */}
          <section className="rounded-xl border border-border/80 bg-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5 bg-[#FBF7EF]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#8E6314]" />
                <h3 className="font-serif text-base font-bold text-foreground">
                  Roles &amp; Admin Panel Permissions
                </h3>
              </div>
              <span className="text-xs text-muted-foreground">{roles.length} role(s)</span>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[190px]">Role</TableHead>
                  <TableHead>Allowed Admin Panels</TableHead>
                  <TableHead className="w-[90px]">Users</TableHead>
                  <TableHead className="text-right w-[140px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {roles.map((role) => (
                  <TableRow key={role.id}>
                    <TableCell className="align-top">
                      <div className="flex items-center gap-1.5 font-semibold text-foreground">
                        {role.name}
                        {role.isSystem && (
                          <Badge variant="secondary" className="text-[10px] gap-1">
                            <Lock className="h-2.5 w-2.5" /> System
                          </Badge>
                        )}
                      </div>
                      {role.description && (
                        <p className="mt-0.5 text-xs text-muted-foreground">{role.description}</p>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1.5">
                        {role.permissions.map((perm) => (
                          <Badge
                            key={perm}
                            variant="outline"
                            className="bg-[#FAF3E6]/70 border-[#ECD7A9] text-[#6E4C10] text-[11px] font-medium"
                          >
                            {permissionLabel(perm)}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-medium text-muted-foreground">
                      {role.userCount}
                    </TableCell>
                    <TableCell className="text-right">
                      {role.isSystem ? (
                        <span className="text-[11px] text-muted-foreground">Full access</span>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                            onClick={() => openEditRole(role)}
                          >
                            <Pencil className="mr-1 h-3.5 w-3.5" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2 text-destructive hover:text-destructive"
                            disabled={role.userCount > 0}
                            title={
                              role.userCount > 0
                                ? "Reassign users before deleting this role"
                                : "Delete role"
                            }
                            onClick={() => void handleDeleteRole(role)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          {/* Users Section */}
          <section className="rounded-xl border border-border/80 bg-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5 bg-[#FBF7EF]">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#8E6314]" />
                <h3 className="font-serif text-base font-bold text-foreground">
                  Staff &amp; Admin Accounts
                </h3>
              </div>
              <span className="text-xs text-muted-foreground">{users.length} account(s)</span>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Assigned Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => {
                  const isSelf = currentUser?.id === u.id;
                  return (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">{u.name}</span>
                          {isSelf && (
                            <Badge variant="outline" className="text-[10px]">
                              You
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">{u.email}</p>
                      </TableCell>
                      <TableCell>
                        <Badge variant={u.isSystemRole ? "default" : "secondary"}>
                          {u.roleName || "Unassigned"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={u.isActive}
                            disabled={isSelf}
                            onCheckedChange={(checked) => void handleQuickToggleActive(u, checked)}
                          />
                          <span className="text-xs text-muted-foreground">
                            {u.isActive ? "Active" : "Suspended"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                            onClick={() => openEditUser(u)}
                          >
                            <Pencil className="mr-1 h-3.5 w-3.5" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2 text-destructive hover:text-destructive"
                            disabled={isSelf}
                            title={isSelf ? "You cannot delete yourself" : "Delete user"}
                            onClick={() => void handleDeleteUser(u)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </section>
        </>
      )}

      {/* Role Create / Edit Dialog */}
      <Dialog open={roleDialogOpen} onOpenChange={(open) => !saving && setRoleDialogOpen(open)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingRole ? `Edit Role: ${editingRole.name}` : "Create Role"}</DialogTitle>
            <DialogDescription>
              Select every `/admin` panel and API capability users with this role can access.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Role Name</Label>
                <Input
                  placeholder="e.g. Shift Supervisor"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Description (optional)</Label>
                <Input
                  placeholder="Short note for team"
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Allowed Admin Panels ({rolePerms.length}/{permissions.length})</Label>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    className="font-medium text-[#8E6314] hover:underline"
                    onClick={() => setRolePerms(permissions.map((p) => p.key))}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="text-muted-foreground hover:underline"
                    onClick={() => setRolePerms([])}
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 max-h-72 overflow-y-auto pr-1">
                {permissions.map((perm) => {
                  const checked = rolePerms.includes(perm.key);
                  return (
                    <label
                      key={perm.key}
                      className={`flex items-start gap-2.5 rounded-lg border p-2.5 cursor-pointer transition-colors ${
                        checked
                          ? "border-[#ECD7A9] bg-[#FAF3E6]/70"
                          : "border-border/70 hover:bg-muted/40"
                      }`}
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleRolePermission(perm.key)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-foreground">{perm.label}</p>
                        <p className="text-[11px] text-muted-foreground leading-snug">
                          {perm.description}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setRoleDialogOpen(false)}>
              Cancel
            </Button>
            <Button disabled={saving} onClick={() => void handleSaveRole()}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {editingRole ? "Save Role" : "Create Role"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* User Create / Edit Dialog */}
      <Dialog open={userDialogOpen} onOpenChange={(open) => !saving && setUserDialogOpen(open)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingUser ? "Edit Staff User" : "Add Staff / Admin User"}</DialogTitle>
            <DialogDescription>
              Users sign in at <code>/admin/login</code> and only see panels enabled on their role.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-1">
            <div className="space-y-1.5">
              <Label>Full Name</Label>
              <Input
                placeholder="e.g. Rohan Sharma"
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Email (Login ID)</Label>
              <Input
                type="email"
                placeholder="rohan@kusumkunja.cafe"
                value={userEmail}
                onChange={(e) => setUserEmail(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                {editingUser ? "New Password (leave blank to keep current)" : "Password"}
              </Label>
              <Input
                type="password"
                placeholder="Minimum 6 characters"
                value={userPassword}
                onChange={(e) => setUserPassword(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Role</Label>
              <Select value={userRoleId} onValueChange={setUserRoleId}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a role" />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>
                      {r.name} ({r.permissions.length} panels)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {editingUser && editingUser.id !== currentUser?.id && (
              <div className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2">
                <div>
                  <p className="text-xs font-medium text-foreground">Account Active</p>
                  <p className="text-[11px] text-muted-foreground">
                    Suspended accounts are blocked from logging in or calling APIs.
                  </p>
                </div>
                <Switch checked={userActive} onCheckedChange={setUserActive} />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setUserDialogOpen(false)}>
              Cancel
            </Button>
            <Button disabled={saving} onClick={() => void handleSaveUser()}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {editingUser ? "Save Changes" : "Create User"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
