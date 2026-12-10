import { useCallback, useEffect, useState } from 'react'
import api from '../services/api'

const emptyForm = {
  name: '',
  email: '',
  password: '',
  role: 'student',
  department: '',
  semester: '',
}

export default function AdminUsers() {
  const [users, setUsers] = useState([])
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const fetchUsers = useCallback(async () => {
    const response = await api.get('/admin/users', {
      params: { page, limit: 10, search },
    })
    const data = response.data?.data
    if (!Array.isArray(data?.users) || !data.pagination) {
      throw new Error('The users response was invalid.')
    }
    return data
  }, [page, search])

  useEffect(() => {
    let cancelled = false
    fetchUsers()
      .then((data) => {
        if (cancelled) return
        setUsers(data.users)
        setPages(data.pagination.pages || 1)
        setError('')
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.response?.data?.message || err.message || 'Unable to load users')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [fetchUsers])

  const loadUsers = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await fetchUsers()
      setUsers(data.users)
      setPages(data.pagination.pages || 1)
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Unable to load users')
    } finally {
      setLoading(false)
    }
  }

  const updateField = (event) => {
    const { name, value } = event.target
    setForm((current) => ({ ...current, [name]: value }))
  }

  const openCreate = () => {
    setEditingId(null)
    setForm(emptyForm)
    setShowForm(true)
    setError('')
    setNotice('')
  }

  const openEdit = (user) => {
    setEditingId(user._id)
    setForm({
      name: user.name || '',
      email: user.email || '',
      password: '',
      role: user.role || 'student',
      department: user.department || '',
      semester: user.semester ?? '',
    })
    setShowForm(true)
    setError('')
    setNotice('')
  }

  const saveUser = async (event) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')

    const payload = {
      name: form.name.trim(),
      email: form.email.trim(),
      role: form.role,
      department: form.department,
      ...(form.semester !== ''
        ? { semester: Number(form.semester) }
        : {}),
    }

    try {
      if (editingId) {
        await api.put(`/admin/users/${editingId}`, payload)
        setNotice('User updated successfully')
      } else {
        await api.post('/admin/users', {
          ...payload,
          password: form.password,
        })
        setNotice('User created successfully')
      }

      setShowForm(false)
      setForm(emptyForm)
      setEditingId(null)
      await loadUsers()
    } catch (err) {
      setError(
        err.response?.data?.message || 'Unable to save user',
      )
    } finally {
      setSaving(false)
    }
  }

  const removeUser = async (user) => {
    const confirmed = window.confirm(
      `Delete ${user.name} (${user.email})? This cannot be undone.`,
    )

    if (!confirmed) return

    setError('')
    setNotice('')

    try {
      await api.delete(`/admin/users/${user._id}`)
      setNotice('User deleted successfully')
      await loadUsers()
    } catch (err) {
      setError(
        err.response?.data?.message || 'Unable to delete user',
      )
    }
  }

  return (
    <div className="p-4 md:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-surface-900">
            User Management
          </h1>
          <p className="text-sm text-surface-500 mt-1">
            Manage StudySphere student and administrator accounts.
          </p>
        </div>

        <button
          onClick={openCreate}
          className="rounded-xl bg-primary-600 text-white px-4 py-2.5 font-semibold hover:bg-primary-700"
        >
          + Add user
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 text-red-700 p-3 text-sm">
          {error}
        </div>
      )}

      {notice && (
        <div role="status" className="rounded-lg bg-green-50 text-green-700 p-3 text-sm">
          {notice}
        </div>
      )}

      <div className="bg-white border border-surface-200 rounded-2xl p-4">
        <label className="block text-sm font-medium mb-2" htmlFor="user-search">
          Search users
        </label>
        <input
          id="user-search"
          value={search}
          onChange={(event) => {
            setLoading(true)
            setError('')
            setSearch(event.target.value)
            setPage(1)
          }}
          placeholder="Search by name or email"
          className="w-full max-w-md rounded-lg border border-surface-300 px-3 py-2"
        />
      </div>

      {showForm && (
        <form
          onSubmit={saveUser}
          className="bg-white border border-surface-200 rounded-2xl p-5 space-y-4"
        >
          <h2 className="text-lg font-semibold">
            {editingId ? 'Edit user' : 'Create user'}
          </h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm space-y-1">
              Name
              <input
                name="name"
                value={form.name}
                onChange={updateField}
                required
                className="w-full rounded-lg border p-2"
              />
            </label>

            <label className="text-sm space-y-1">
              Email
              <input
                name="email"
                type="email"
                value={form.email}
                onChange={updateField}
                required
                className="w-full rounded-lg border p-2"
              />
            </label>

            {!editingId && (
              <label className="text-sm space-y-1">
                Temporary password
                <input
                  name="password"
                  type="password"
                  value={form.password}
                  onChange={updateField}
                  minLength={6}
                  required
                  className="w-full rounded-lg border p-2"
                />
              </label>
            )}

            <label className="text-sm space-y-1">
              Role
              <select
                name="role"
                value={form.role}
                onChange={updateField}
                className="w-full rounded-lg border p-2"
              >
                <option value="student">Student</option>
                <option value="admin">Admin</option>
              </select>
            </label>

            <label className="text-sm space-y-1">
              Department
              <input
                name="department"
                value={form.department}
                onChange={updateField}
                className="w-full rounded-lg border p-2"
              />
            </label>

            <label className="text-sm space-y-1">
              Semester
              <input
                name="semester"
                type="number"
                min="1"
                value={form.semester}
                onChange={updateField}
                className="w-full rounded-lg border p-2"
              />
            </label>
          </div>

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-primary-600 text-white px-4 py-2 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save user'}
            </button>

            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border px-4 py-2"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-surface-200 rounded-2xl overflow-x-auto">
        {loading ? (
          <p className="p-6 text-surface-500">Loading users...</p>
        ) : users.length === 0 ? (
          <p className="p-6 text-surface-500">No users found.</p>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-surface-50 text-surface-600">
              <tr>
                <th className="p-4">User</th>
                <th className="p-4">Department</th>
                <th className="p-4">Role</th>
                <th className="p-4">Actions</th>
              </tr>
            </thead>

            <tbody>
              {users.map((user) => (
                <tr key={user._id} className="border-t">
                  <td className="p-4">
                    <div className="font-medium">{user.name}</div>
                    <div className="text-surface-500">{user.email}</div>
                  </td>

                  <td className="p-4">
                    {user.department || '—'}
                  </td>

                  <td className="p-4">
                    <span className="rounded-full bg-surface-100 px-2.5 py-1">
                      {user.role || 'student'}
                    </span>
                  </td>

                  <td className="p-4">
                    <div className="flex gap-3">
                      <button
                        onClick={() => openEdit(user)}
                        className="text-primary-600 hover:underline"
                      >
                        Edit
                      </button>

                      <button
                        onClick={() => removeUser(user)}
                        className="text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="flex items-center justify-between p-4 border-t">
          <span className="text-sm text-surface-500">
            Page {page} of {pages}
          </span>

          <div className="flex gap-2">
            <button
              disabled={page <= 1 || loading}
              onClick={() => {
                setLoading(true)
                setError('')
                setPage((current) => current - 1)
              }}
              className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            >
              Previous
            </button>

            <button
              disabled={page >= pages || loading}
              onClick={() => {
                setLoading(true)
                setError('')
                setPage((current) => current + 1)
              }}
              className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
