window.__ModuleLoader__.load({
  id: 'dsh-my-projects',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useCallback, useRef, useLayoutEffect } = React

    const API = 'my-projects/api'

    /* ------------------------------------------------------------ 数据请求 */

    async function request(action, init) {
      const response = await fetch(`${API}/${action}`, {
        cache: 'no-store',
        ...init,
        headers: { 'content-type': 'application/json', ...(init && init.headers) },
      })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || payload === null || payload.ok === false) {
        const message = payload && typeof payload.error === 'string' ? payload.error : `请求失败（${response.status}），请重试`
        throw new Error(message)
      }
      return payload
    }

    function post(action, body) {
      return request(action, { method: 'POST', body: JSON.stringify(body ?? {}) })
    }

    async function streamChat(body, onEvent, signal) {
      const response = await fetch(`${API}/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })
      if (!response.ok && response.body === null) {
        throw new Error(`对话请求失败（${response.status}），请重试`)
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let boundary = buffer.indexOf('\n\n')
        while (boundary !== -1) {
          const chunk = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          if (chunk.startsWith('data:')) {
            const raw = chunk.slice(5).trim()
            if (raw !== '') {
              try {
                onEvent(JSON.parse(raw))
              } catch {
                /* 忽略不完整的事件 */
              }
            }
          }
          boundary = buffer.indexOf('\n\n')
        }
      }
    }

    /* -------------------------------------------------------------- 小工具 */

    const STATUS_TEXT = {
      active: '活跃',
      paused: '搁置',
      archived: '归档',
      unknown: '未识别',
    }

    const STATUS_TONE = {
      active: 'ok',
      paused: 'warn',
      archived: 'idle',
      unknown: 'idle',
    }

    function statusText(status) {
      return STATUS_TEXT[status] ?? status ?? '未识别'
    }

    function formatDate(ms) {
      if (typeof ms !== 'number' || ms <= 0) return '—'
      const date = new Date(ms)
      const pad = (value) => String(value).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    }

    function formatRelative(ms) {
      if (typeof ms !== 'number' || ms <= 0) return '无记录'
      const days = Math.round((Date.now() - ms) / 86400000)
      if (days <= 0) return '今天'
      if (days === 1) return '昨天'
      if (days < 30) return `${days} 天前`
      if (days < 365) return `${Math.floor(days / 30)} 个月前`
      return `${Math.floor(days / 365)} 年前`
    }

    function formatSize(bytes) {
      if (typeof bytes !== 'number' || bytes <= 0) return '—'
      if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
      if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
      return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
    }

    function splitList(value) {
      return String(value ?? '')
        .split(/[,，、;；\n]/)
        .map((item) => item.trim())
        .filter((item) => item !== '')
    }

    /* -------------------------------------------------------------- 展示组件 */

    function StatusBadge({ status }) {
      return h(
        'span',
        { className: `mpp-status mpp-status-${STATUS_TONE[status] ?? 'idle'}` },
        h('span', { className: 'mpp-dot', 'aria-hidden': 'true' }),
        statusText(status),
      )
    }

    function Chip({ children, tone }) {
      return h('span', { className: `mpp-chip${tone === undefined ? '' : ` mpp-chip-${tone}`}` }, children)
    }

    function Empty({ title, hint, action }) {
      return h(
        'div',
        { className: 'mpp-empty' },
        h('div', { className: 'mpp-empty-title' }, title),
        hint === undefined ? null : h('div', { className: 'mpp-empty-hint' }, hint),
        action === undefined || action === null ? null : h('div', { className: 'mpp-empty-action' }, action),
      )
    }

    function Field({ label, hint, children }) {
      return h(
        'label',
        { className: 'mpp-field' },
        h('span', { className: 'mpp-field-label' }, label),
        children,
        hint === undefined ? null : h('span', { className: 'mpp-field-hint' }, hint),
      )
    }

    function FolderGlyph({ size }) {
      const edge = typeof size === 'number' ? size : 14
      return h(
        'svg',
        { width: edge, height: edge, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M1.8 4.6c0-.7.6-1.3 1.3-1.3h3.1l1.3 1.4h5.4c.7 0 1.3.6 1.3 1.3v5.9c0 .7-.6 1.3-1.3 1.3H3.1c-.7 0-1.3-.6-1.3-1.3V4.6Z',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinejoin: 'round',
        }),
      )
    }

    function ProjectRow({ project, active, onSelect, onOpen, dragging, dropHint, onDragStart, onDragEnd, onDragOver, onDrop, onDragLeave }) {
      const stack = project.manualStack ?? project.stack.map((group) => group.items.map((item) => item.name)).flat()
      const hintClass = dropHint === undefined ? '' : ` mpp-row-drop-${dropHint}`
      return h(
        'div',
        {
          role: 'button',
          tabIndex: 0,
          draggable: true,
          className: `mpp-row${active ? ' mpp-row-active' : ''}${dragging ? ' mpp-row-dragging' : ''}${hintClass}`,
          onClick: () => onSelect(project.name),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onSelect(project.name)
            }
          },
          onDragStart,
          onDragEnd,
          onDragOver,
          onDragLeave,
          onDrop,
        },
        h(
          'div',
          { className: 'mpp-row-head' },
          h('span', { className: 'mpp-drag-dots', 'aria-hidden': 'true' }, '⋮⋮'),
          h('span', { className: 'mpp-row-title' }, project.title),
          project.version === null ? null : h('span', { className: 'mpp-version' }, `v${project.version}`),
          h(
            'span',
            {
              className: 'mpp-row-open',
              role: 'button',
              tabIndex: 0,
              title: '打开本地文件夹',
              onClick: (event) => {
                event.stopPropagation()
                onOpen(project.name)
              },
              onKeyDown: (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  event.stopPropagation()
                  onOpen(project.name)
                }
              },
            },
            h(FolderGlyph, { size: 14 }),
          ),
        ),
        h(
          'div',
          { className: 'mpp-row-meta' },
          h(StatusBadge, { status: project.status }),
          h('span', { className: 'mpp-muted' }, project.category),
          h('span', { className: 'mpp-muted' }, formatRelative(project.lastActivity)),
          project.vault === null ? null : h('span', { className: 'mpp-muted' }, `笔记 ${project.vault.noteCount}`),
        ),
        stack.length === 0
          ? null
          : h('div', { className: 'mpp-row-stack' }, stack.slice(0, 4).map((name) => h(Chip, { key: name }, name))),
      )
    }

    function GroupDialog({ mode, group, onClose, onSubmit }) {
      const [name, setName] = useState(group === null ? '' : group.name)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const submit = async () => {
        if (name.trim() === '') {
          setError('请填写分组名称')
          return
        }
        setBusy(true)
        setError(null)
        try {
          await onSubmit(name.trim())
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '保存失败，请重试')
        } finally {
          setBusy(false)
        }
      }
      return h(
        'div',
        { className: 'mpp-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': mode === 'create' ? '新建分组' : '重命名分组' },
        h(
          'div',
          { className: 'mpp-dialog mpp-dialog-small' },
          h('div', { className: 'mpp-dialog-title' }, mode === 'create' ? '新建分组' : '重命名分组'),
          h(Field, { label: '分组名称' }, h('input', { className: 'mpp-input', value: name, onChange: (event) => setName(event.target.value), autoFocus: true })),
          error === null ? null : h('div', { className: 'mpp-error' }, `${error}。`),
          h(
            'div',
            { className: 'mpp-actions' },
            h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: submit, disabled: busy }, busy ? '保存中…' : '保存'),
            h('button', { type: 'button', className: 'mpp-btn', onClick: onClose, disabled: busy }, '取消'),
          ),
        ),
      )
    }

    function StackBlock({ project }) {
      if (project.manualStack !== null) {
        return h(
          'div',
          { className: 'mpp-chips' },
          project.manualStack.length === 0
            ? h('span', { className: 'mpp-muted' }, '未填写')
            : project.manualStack.map((item) => h(Chip, { key: item }, item)),
        )
      }
      if (project.stack.length === 0) {
        return h('span', { className: 'mpp-muted' }, '未识别到技术栈，可点“编辑”手动填写')
      }
      return h(
        'div',
        { className: 'mpp-groups' },
        project.stack.map((group) =>
          h(
            'div',
            { className: 'mpp-group', key: group.name },
            h('div', { className: 'mpp-group-name' }, group.name),
            h(
              'div',
              { className: 'mpp-chips' },
              group.items.map((item) =>
                h(Chip, { key: `${group.name}:${item.name}` }, item.name, item.version === undefined ? null : h('span', { className: 'mpp-chip-ver' }, item.version)),
              ),
            ),
          ),
        ),
      )
    }

    function LanguageBar({ languages }) {
      if (!Array.isArray(languages) || languages.length === 0) {
        return h('span', { className: 'mpp-muted' }, '没有可统计的源码文件')
      }
      return h(
        'div',
        { className: 'mpp-langs' },
        languages.map((language) =>
          h(
            'div',
            { className: 'mpp-lang', key: language.name },
            h('span', { className: 'mpp-lang-name' }, language.name),
            h(
              'span',
              { className: 'mpp-lang-track' },
              h('span', { className: 'mpp-lang-fill', style: { width: `${Math.max(4, language.percent)}%` } }),
            ),
            h('span', { className: 'mpp-lang-num' }, `${language.percent}%`),
          ),
        ),
      )
    }

    function VaultBlock({ project, onOpenNote }) {
      if (project.vault === null) {
        return h(
          'div',
          { className: 'mpp-vault-empty' },
          h('span', { className: 'mpp-muted' }, '知识库里还没有这个项目的笔记。建一条后会自动关联。'),
        )
      }
      const vault = project.vault
      const grouped = new Map()
      for (const note of vault.notes) {
        const list = grouped.get(note.kind) ?? []
        list.push(note)
        grouped.set(note.kind, list)
      }
      return h(
        'div',
        { className: 'mpp-vault' },
        h(
          'div',
          { className: 'mpp-vault-head' },
          h(
            'button',
            { type: 'button', className: 'mpp-vault-path mpp-link', title: vault.mainFile, onClick: () => onOpenNote(vault.mainFile) },
            vault.mainTitle,
          ),
          h('span', { className: 'mpp-muted' }, `${vault.noteCount} 篇 · 覆盖 ${vault.docCoverage} 类`),
        ),
        h(
          'div',
          { className: 'mpp-vault-groups' },
          [...grouped.entries()].map(([kind, notes]) =>
            h(
              'div',
              { className: 'mpp-vault-group', key: kind },
              h('div', { className: 'mpp-group-name' }, kind),
              h(
                'ul',
                { className: 'mpp-note-list' },
                notes.map((note) =>
                  h(
                    'li',
                    { key: note.file },
                    h(
                      'button',
                      { type: 'button', className: 'mpp-note-link', title: note.file, onClick: () => onOpenNote(note.file) },
                      note.title,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      )
    }

    function DocChecklist({ project }) {
      const vaultKinds = new Set(project.vault === null ? [] : project.vault.notes.map((note) => note.kind))
      const items = [
        ['需求与产品', vaultKinds.has('需求与产品')],
        ['架构与技术栈', project.stack.length > 0 || vaultKinds.has('架构与技术栈')],
        ['设计决策', vaultKinds.has('设计决策')],
        ['进度与路线', vaultKinds.has('进度与路线')],
        ['测试与评测', project.docs.tests || vaultKinds.has('测试与评测')],
        ['部署与运维', vaultKinds.has('部署与运维')],
        ['经验与复盘', vaultKinds.has('经验与复盘')],
        ['变更记录', project.docs.changelog],
      ]
      return h(
        'div',
        { className: 'mpp-docs' },
        items.map(([label, done]) =>
          h(
            'span',
            { className: `mpp-doc${done ? ' mpp-doc-done' : ''}`, key: label },
            h('span', { 'aria-hidden': 'true' }, done ? '✓' : '·'),
            label,
          ),
        ),
      )
    }

    function Meta({ project }) {
      const rows = [
        ['路径', project.path],
        ['版本', project.version === null ? '未识别' : `v${project.version}`],
        ['技术栈来源', project.hasManual ? '手动 / 识别' : '自动识别'],
        ['简介来源', { manual: '手动填写', readme: 'README 提取', vault: '知识库笔记', none: '未生成' }[project.summarySource] ?? '未生成'],
        ['最近活动', `${formatDate(project.lastActivity)}（${formatRelative(project.lastActivity)}）`],
        ['代码规模', `${project.fileCount} 个文件 · ${formatSize(project.sizeBytes)}`],
        ['Git', project.git === null ? '未初始化' : `${project.git.branch ?? '—'}${project.git.remote === undefined ? '' : ` · ${project.git.remote}`}`],
        ['文档目录', `${project.docs.docsCount} 篇${project.docs.readme ? ' · 有 README' : ' · 缺 README'}`],
      ]
      return h(
        'dl',
        { className: 'mpp-meta' },
        rows.flatMap(([label, value]) => [
          h('dt', { key: `${label}-k` }, label),
          h('dd', { key: `${label}-v`, title: String(value) }, String(value)),
        ]),
      )
    }

    /* -------------------------------------------------------------- 编辑表单 */

    function Editor({ project, onCancel, onSaved }) {
      const [draft, setDraft] = useState(() => ({
        title: project.title,
        version: project.version ?? '',
        summary: project.summary ?? '',
        status: project.status,
        category: project.category,
        stack: (project.manualStack ?? []).join('，'),
        tags: project.tags.join('，'),
      }))
      const [saving, setSaving] = useState(false)
      const [error, setError] = useState(null)

      const update = (key) => (event) => {
        const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value
        setDraft((current) => ({ ...current, [key]: value }))
      }

      const save = async () => {
        setSaving(true)
        setError(null)
        const stack = splitList(draft.stack)
        try {
          await post('project/save', {
            name: project.name,
            patch: {
              title: draft.title,
              version: draft.version,
              summary: draft.summary,
              status: draft.status,
              category: draft.category,
              stack: stack.length > 0 ? stack : null,
              tags: splitList(draft.tags),
            },
          })
          await onSaved()
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '保存失败，请重试')
        } finally {
          setSaving(false)
        }
      }

      return h(
        'div',
        { className: 'mpp-editor' },
        h(
          'div',
          { className: 'mpp-editor-grid' },
          h(Field, { label: '标题' }, h('input', { className: 'mpp-input', value: draft.title, onChange: update('title') })),
          h(Field, { label: '版本' }, h('input', { className: 'mpp-input', value: draft.version, onChange: update('version'), placeholder: '如 1.2.0' })),
          h(
            Field,
            { label: '状态' },
            h(
              'select',
              { className: 'mpp-input', value: draft.status, onChange: update('status') },
              h('option', { value: 'active' }, '活跃'),
              h('option', { value: 'paused' }, '搁置'),
              h('option', { value: 'archived' }, '归档'),
            ),
          ),
          h(Field, { label: '分类' }, h('input', { className: 'mpp-input', value: draft.category, onChange: update('category'), placeholder: '如 全栈应用' })),
        ),
        h(
          Field,
          { label: '简介', hint: '留空则回退到 README 或知识库摘要' },
          h('textarea', { className: 'mpp-input mpp-textarea', value: draft.summary, onChange: update('summary'), rows: 3 }),
        ),
        h(
          Field,
          { label: '技术栈', hint: '填写后替换自动识别结果；留空保持自动识别' },
          h('input', { className: 'mpp-input', value: draft.stack, onChange: update('stack'), placeholder: 'Vue 3.5，FastAPI 0.115，PostgreSQL 17' }),
        ),
        h(Field, { label: '标签' }, h('input', { className: 'mpp-input', value: draft.tags, onChange: update('tags'), placeholder: '用逗号分隔' })),
        error === null ? null : h('div', { className: 'mpp-error' }, `${error}。请修改后重试。`),
        h(
          'div',
          { className: 'mpp-actions' },
          h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: save, disabled: saving }, saving ? '保存中…' : '保存'),
          h('button', { type: 'button', className: 'mpp-btn', onClick: onCancel, disabled: saving }, '取消'),
        ),
      )
    }

    /* -------------------------------------------------------------- 新建项目 */

    function DirectoryBrowser({ title, initialPath, onCancel, onPick }) {
      const [state, setState] = useState({ loading: true, listing: null, error: null })
      const [roots, setRoots] = useState([])
      const [pathInput, setPathInput] = useState(initialPath ?? '')
      const [newName, setNewName] = useState('')
      const [creating, setCreating] = useState(false)

      useEffect(() => {
        let cancelled = false
        request('settings/roots')
          .then((payload) => {
            if (!cancelled) setRoots(Array.isArray(payload.roots) ? payload.roots : [])
          })
          .catch(() => undefined)
        return () => {
          cancelled = true
        }
      }, [])

      const load = useCallback(async (target) => {
        setState({ loading: true, listing: null, error: null })
        try {
          const payload = await request(`settings/list${target === undefined || target === '' ? '' : `?path=${encodeURIComponent(target)}`}`)
          setState({ loading: false, listing: payload, error: null })
          setPathInput(payload.path)
        } catch (problem) {
          setState({ loading: false, listing: null, error: problem instanceof Error ? problem.message : '目录读取失败' })
        }
      }, [])

      useEffect(() => {
        load(initialPath ?? '')
      }, [load, initialPath])

      const createFolder = async () => {
        const name = newName.trim()
        if (name === '' || state.listing === null) return
        setCreating(true)
        try {
          const result = await post('settings/create-dir', { path: state.listing.path, name })
          setNewName('')
          await load(result.path)
        } catch (problem) {
          setState((current) => ({ ...current, error: problem instanceof Error ? problem.message : '新建文件夹失败' }))
        } finally {
          setCreating(false)
        }
      }

      const listing = state.listing
      return h(
        'div',
        { className: 'mpp-overlay mpp-overlay-top', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h(
          'div',
          { className: 'mpp-dialog mpp-dialog-browse' },
          h('div', { className: 'mpp-dialog-title' }, title),
          roots.length === 0
            ? null
            : h(
                'div',
                { className: 'mpp-browse-roots' },
                roots.map((root) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      key: root.path,
                      className: `mpp-chip${listing !== null && listing.path.toLowerCase().startsWith(root.path.toLowerCase()) ? ' mpp-chip-brand' : ' mpp-chip-plain'}`,
                      onClick: () => load(root.path),
                    },
                    root.name,
                  ),
                ),
              ),
          h(
            'div',
            { className: 'mpp-browse-goto' },
            h('input', {
              className: 'mpp-input',
              value: pathInput,
              onChange: (event) => setPathInput(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  load(pathInput.trim())
                }
              },
              placeholder: '输入完整路径后回车',
            }),
            h('button', { type: 'button', className: 'mpp-btn', onClick: () => load(pathInput.trim()) }, '转到'),
          ),
          listing === null
            ? null
            : h(
                'div',
                { className: 'mpp-browse-crumbs' },
                listing.crumbs.map((crumb) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      key: crumb.path,
                      className: 'mpp-crumb',
                      onClick: () => load(crumb.path),
                      title: crumb.path,
                    },
                    crumb.name,
                  ),
                ),
              ),
          listing === null
            ? null
            : h('div', { className: 'mpp-browse-current', title: listing.path }, listing.path),
          h(
            'div',
            { className: 'mpp-browse-list' },
            state.loading ? h('div', { className: 'mpp-readme-state' }, '正在读取目录…') : null,
            state.error === null ? null : h('div', { className: 'mpp-error' }, state.error),
            listing === null
              ? null
              : listing.entries.length === 0
                ? h('div', { className: 'mpp-readme-state' }, '这个目录下没有子文件夹')
                : listing.entries.map((entry) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        key: entry.path,
                        className: `mpp-browse-row${entry.hidden ? ' mpp-browse-hidden' : ''}`,
                        onClick: () => load(entry.path),
                        title: entry.path,
                      },
                      h('span', { className: 'mpp-browse-icon' }, '📁'),
                      h('span', { className: 'mpp-browse-name' }, entry.name),
                    ),
                  ),
            listing !== null && listing.truncated ? h('div', { className: 'mpp-field-hint' }, '目录过大，只显示了一部分') : null,
          ),
          h(
            'div',
            { className: 'mpp-browse-new' },
            h('input', {
              className: 'mpp-input',
              value: newName,
              onChange: (event) => setNewName(event.target.value),
              placeholder: '新建文件夹名称',
            }),
            h('button', { type: 'button', className: 'mpp-btn', onClick: createFolder, disabled: creating || newName.trim() === '' }, creating ? '创建中…' : '新建'),
          ),
          h(
            'div',
            { className: 'mpp-actions' },
            h('button', { type: 'button', className: 'mpp-btn', onClick: onCancel }, '取消'),
            h(
              'button',
              { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: () => onPick(listing === null ? '' : listing.path), disabled: listing === null },
              '选择此文件夹',
            ),
          ),
        ),
      )
    }


    function SettingsDialog({ setup, firstRun, onClose, onSaved }) {
      const [draft, setDraft] = useState({
        rootDir: setup.rootDir ?? '',
        vaultDir: setup.vaultDir ?? '',
        extraProjects: Array.isArray(setup.extraProjects) ? [...setup.extraProjects] : [],
      })
      const [manual, setManual] = useState('')
      const [vaults, setVaults] = useState(null)
      const [busy, setBusy] = useState(false)
      const [browser, setBrowser] = useState(null)
      const [error, setError] = useState(null)
      const [agentState, setAgentState] = useState(null)
      const [agentError, setAgentError] = useState(null)
      const [agentBusy, setAgentBusy] = useState(null)

      useEffect(() => {
        let cancelled = false
        request('agent-skills')
          .then((payload) => {
            if (!cancelled) setAgentState(payload)
          })
          .catch(() => {
            /* 设置弹窗里显示“读取失败”，不阻塞目录设置 */
            if (!cancelled) setAgentState({ agents: [], version: '' })
          })
        return () => {
          cancelled = true
        }
      }, [])

      const installAgents = async (agent) => {
        setAgentBusy(agent)
        setAgentError(null)
        try {
          const payload = await post('agent-skills/install', { agent })
          setAgentState(payload)
        } catch (problem) {
          setAgentError(problem instanceof Error ? problem.message : '安装技能失败，请稍后重试')
        } finally {
          setAgentBusy(null)
        }
      }

      useEffect(() => {
        let cancelled = false
        request('obsidian/vaults')
          .then((payload) => {
            if (!cancelled) setVaults(Array.isArray(payload.vaults) ? payload.vaults : [])
          })
          .catch(() => {
            if (!cancelled) setVaults([])
          })
        return () => {
          cancelled = true
        }
      }, [])

      const applyPick = (path) => {
        if (browser === null) return
        if (browser.target === 'root') setDraft((current) => ({ ...current, rootDir: path }))
        else if (browser.target === 'vault') setDraft((current) => ({ ...current, vaultDir: path }))
        else {
          setDraft((current) =>
            current.extraProjects.includes(path) ? current : { ...current, extraProjects: [...current.extraProjects, path] },
          )
        }
        setBrowser(null)
      }

      const addManual = () => {
        const value = manual.trim()
        if (value === '' || draft.extraProjects.includes(value)) return
        setDraft((current) => ({ ...current, extraProjects: [...current.extraProjects, value] }))
        setManual('')
      }

      const save = async () => {
        setBusy(true)
        setError(null)
        try {
          const result = await post('settings', {
            rootDir: draft.rootDir.trim(),
            vaultDir: draft.vaultDir.trim(),
            extraProjects: draft.extraProjects,
          })
          onSaved(result.overview)
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '保存失败，请重试')
        } finally {
          setBusy(false)
        }
      }

      const dialog = h(
        'div',
        { className: 'mpp-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': firstRun ? '选择项目目录' : '设置' },
        h(
          'div',
          { className: 'mpp-dialog mpp-dialog-settings' },
          h('div', { className: 'mpp-dialog-title' }, firstRun ? '欢迎使用我的项目' : '设置'),
          firstRun
            ? h('p', { className: 'mpp-dialog-hint' }, '选一个存放所有项目的根目录。之后可以在工具栏的「设置」里改 Obsidian 知识库、添加外部文件夹，并给 Claude Code / Codex 安装技能。')
            : null,
          h(
            Field,
            { label: '项目根目录' },
            h(
              'div',
              { className: 'mpp-path-row' },
              h('input', {
                className: 'mpp-input',
                value: draft.rootDir,
                onChange: (event) => setDraft((current) => ({ ...current, rootDir: event.target.value })),
                placeholder: '例如 D:\\Projects',
              }),
              h(
                'button',
                { type: 'button', className: 'mpp-btn', onClick: () => setBrowser({ target: 'root' }) },
                '选择',
              ),
            ),
          ),
          h(
            Field,
            { label: 'Obsidian 知识库', hint: '可留空。填了会按 projects/ 下的笔记自动关联项目。' },
            h(
              'div',
              { className: 'mpp-path-row' },
              h('input', {
                className: 'mpp-input',
                value: draft.vaultDir,
                onChange: (event) => setDraft((current) => ({ ...current, vaultDir: event.target.value })),
                placeholder: '例如 D:\\Obsidian\\MyVault',
              }),
              h(
                'button',
                { type: 'button', className: 'mpp-btn', onClick: () => setBrowser({ target: 'vault' }) },
                '选择',
              ),
            ),
          ),
          vaults === null
            ? null
            : vaults.length === 0
              ? h('p', { className: 'mpp-field-hint' }, '没有检测到本机 Obsidian 库，可以手动填写或选择目录。')
              : h(
                  'div',
                  { className: 'mpp-vault-picks' },
                  h('span', { className: 'mpp-field-hint' }, '检测到：'),
                  vaults.map((vault) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        key: vault.path,
                        className: `mpp-chip mpp-chip-${draft.vaultDir === vault.path ? 'brand' : 'plain'}`,
                        onClick: () => setDraft((current) => ({ ...current, vaultDir: vault.path })),
                        title: vault.path,
                      },
                      vault.name,
                    ),
                  ),
                ),
          h(
            'div',
            { className: 'mpp-settings-block' },
            h('div', { className: 'mpp-field-label' }, '单独添加的项目文件夹'),
            draft.extraProjects.length === 0
              ? h('p', { className: 'mpp-field-hint' }, '根目录之外的项目，可以在这里单独添加。')
              : h(
                  'ul',
                  { className: 'mpp-settings-list' },
                  draft.extraProjects.map((entry) =>
                    h(
                      'li',
                      { key: entry, className: 'mpp-settings-row' },
                      h('span', { className: 'mpp-settings-path', title: entry }, entry),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'mpp-icon-btn',
                          onClick: () =>
                            setDraft((current) => ({ ...current, extraProjects: current.extraProjects.filter((item) => item !== entry) })),
                        },
                        '移除',
                      ),
                    ),
                  ),
                ),
            h(
              'div',
              { className: 'mpp-path-row' },
              h('input', {
                className: 'mpp-input',
                value: manual,
                onChange: (event) => setManual(event.target.value),
                placeholder: '粘贴项目文件夹完整路径',
              }),
              h('button', { type: 'button', className: 'mpp-btn', onClick: addManual, disabled: manual.trim() === '' }, '添加'),
              h(
                'button',
                { type: 'button', className: 'mpp-btn', onClick: () => setBrowser({ target: 'extra' }) },
                '浏览',
              ),
            ),
          ),
          firstRun
            ? null
            : h(
                'div',
                { className: 'mpp-settings-block' },
                h(
                  'div',
                  { className: 'mpp-settings-block-head' },
                  h('div', { className: 'mpp-field-label' }, '外部 Agent 技能'),
                  h(
                    'button',
                    { type: 'button', className: 'mpp-btn', disabled: agentBusy !== null || agentState === null, onClick: () => installAgents('all') },
                    agentBusy === 'all' ? '安装中…' : '全部安装 / 更新',
                  ),
                ),
                h('p', { className: 'mpp-field-hint' }, '让 Claude Code 和 Codex 也能初始化项目和写任务规划。DSH 里已自动提供这两个技能。'),
                agentState === null
                  ? h('p', { className: 'mpp-field-hint' }, '正在读取安装状态…')
                  : h(
                      'div',
                      { className: 'mpp-agent-rows' },
                      agentState.agents.map((agent) =>
                        h(
                          'div',
                          { className: 'mpp-agent-row', key: agent.id },
                          h(
                            'div',
                            { className: 'mpp-agent-info' },
                            h('div', { className: 'mpp-agent-name' }, agent.name),
                            h(
                              'div',
                              { className: 'mpp-field-hint', title: agent.skillsDir },
                              agent.conflicts.length > 0
                                ? `有同名技能目录未覆盖：${agent.conflicts.join('、')}`
                                : agent.installed
                                  ? agent.outdated
                                    ? `已安装 ${agent.version}，可更新到 ${agentState.version}`
                                    : `已安装 ${agent.version || agentState.version}`
                                  : agent.partial
                                    ? '只装了一部分，点安装补齐'
                                    : '未安装',
                            ),
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'mpp-btn',
                              disabled: agentBusy !== null || agent.conflicts.length > 0,
                              onClick: () => installAgents(agent.id),
                            },
                            agentBusy === agent.id ? '安装中…' : agent.conflicts.length > 0 ? '需手动处理' : agent.installed ? (agent.outdated ? '更新' : '重装') : '安装',
                          ),
                        ),
                      ),
                    ),
                agentError === null ? null : h('div', { className: 'mpp-error' }, agentError),
              ),
          error === null ? null : h('div', { className: 'mpp-error' }, `${error}。`),
          h(
            'div',
            { className: 'mpp-actions' },
            h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: save, disabled: busy }, busy ? '保存中…' : '保存'),
            h('button', { type: 'button', className: 'mpp-btn', onClick: onClose, disabled: busy }, firstRun ? '稍后设置' : '取消'),
          ),
        ),
      )

      const initialPath = () => {
        if (browser === null) return ''
        if (browser.target === 'root') return draft.rootDir
        if (browser.target === 'vault') return draft.vaultDir
        return ''
      }
      return h(
        React.Fragment,
        null,
        dialog,
        browser === null
          ? null
          : h(DirectoryBrowser, {
              title: browser.target === 'root' ? '选择项目根目录' : browser.target === 'vault' ? '选择知识库目录' : '添加项目文件夹',
              initialPath: initialPath(),
              onCancel: () => setBrowser(null),
              onPick: applyPick,
            }),
      )
    }


    function CreateDialog({ onClose, onCreated }) {
      const [draft, setDraft] = useState({ name: '', summary: '', stack: '', category: '', makeVaultNote: true })
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)

      const update = (key) => (event) => {
        const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value
        setDraft((current) => ({ ...current, [key]: value }))
      }

      const submit = async () => {
        if (draft.name.trim() === '') {
          setError('请填写项目名称')
          return
        }
        setBusy(true)
        setError(null)
        try {
          const result = await post('project/create', {
            name: draft.name.trim(),
            summary: draft.summary.trim(),
            stack: splitList(draft.stack),
            category: draft.category.trim(),
            makeVaultNote: draft.makeVaultNote,
          })
          await onCreated(result.created.slug)
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '新建失败，请重试')
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        { className: 'mpp-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': '新建项目' },
        h(
          'div',
          { className: 'mpp-dialog' },
          h('div', { className: 'mpp-dialog-title' }, '新建项目'),
          h(Field, { label: '项目名称', hint: '同时作为文件夹名，会建在项目根目录下' }, h('input', { className: 'mpp-input', value: draft.name, onChange: update('name'), autoFocus: true })),
          h(Field, { label: '一句话简介' }, h('textarea', { className: 'mpp-input mpp-textarea', value: draft.summary, onChange: update('summary'), rows: 2 })),
          h(Field, { label: '技术栈' }, h('input', { className: 'mpp-input', value: draft.stack, onChange: update('stack'), placeholder: 'Vue 3，FastAPI，PostgreSQL' })),
          h(Field, { label: '分类' }, h('input', { className: 'mpp-input', value: draft.category, onChange: update('category'), placeholder: '如 全栈应用' })),
          h(
            'label',
            { className: 'mpp-check' },
            h('input', { type: 'checkbox', checked: draft.makeVaultNote, onChange: update('makeVaultNote') }),
            '同时在知识库建项目笔记',
          ),
          error === null ? null : h('div', { className: 'mpp-error' }, `${error}。`),
          h(
            'div',
            { className: 'mpp-actions' },
            h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: submit, disabled: busy }, busy ? '创建中…' : '创建'),
            h('button', { type: 'button', className: 'mpp-btn', onClick: onClose, disabled: busy }, '取消'),
          ),
        ),
      )
    }

    /* -------------------------------------------------------------- 任务与对话 */

    const TASK_STATUS_TEXT = { todo: '待办', doing: '进行中', blocked: '阻塞', done: '已完成' }

    function sumUsage(messages) {
      const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
      for (const message of messages) {
        if (message === null || typeof message !== 'object' || message.usage === undefined || message.usage === null) continue
        for (const key of Object.keys(total)) {
          if (Number.isFinite(message.usage[key])) total[key] += message.usage[key]
        }
      }
      return total
    }

    function estimateCost(usage, price) {
      if (usage === null || usage === undefined || price === undefined || price === null) return null
      const input = (usage.inputTokens ?? 0) * (Number(price.input) || 0) / 1000000
      const output = (usage.outputTokens ?? 0) * (Number(price.output) || 0) / 1000000
      return input + output
    }

    function formatTokens(value) {
      if (typeof value !== 'number' || value <= 0) return '0'
      if (value >= 1000000) return `${(value / 1000000).toFixed(2)}M`
      if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
      return String(value)
    }

    const vendorUrl = (file) => new URL(`my-projects/vendor/${file}`, document.baseURI).href

    let markdownPromise
    function loadMarkdownRenderer() {
      if (markdownPromise === undefined) {
        markdownPromise = Promise.all([import(vendorUrl('marked.esm.js')), import(vendorUrl('purify.es.mjs'))]).then(
          ([markedModule, purifyModule]) => ({
            marked: markedModule.marked ?? markedModule.default,
            purify: purifyModule.default ?? purifyModule,
          }),
        )
      }
      return markdownPromise
    }

    function rewriteAssetUrls(html, projectName, readmePath) {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const slash = readmePath.lastIndexOf('/')
      const dir = slash === -1 ? '' : readmePath.slice(0, slash)
      const fileUrl = (relative) => {
        const clean = relative.replace(/^\.\//, '')
        const full = dir === '' ? clean : `${dir}/${clean}`
        return `${API}/project/file?project=${encodeURIComponent(projectName)}&path=${encodeURIComponent(full)}`
      }
      for (const image of doc.querySelectorAll('img')) {
        const src = image.getAttribute('src') ?? ''
        if (src === '' || /^(https?:|data:|blob:|#)/i.test(src)) continue
        image.setAttribute('src', fileUrl(src))
        image.setAttribute('loading', 'lazy')
      }
      for (const link of doc.querySelectorAll('a')) {
        const href = link.getAttribute('href') ?? ''
        if (href === '' || /^(https?:|mailto:|#)/i.test(href)) continue
        link.setAttribute('href', fileUrl(href))
        link.setAttribute('target', '_blank')
        link.setAttribute('rel', 'noreferrer')
      }
      return doc.body.innerHTML
    }

    function ReadmeView({ project }) {
      const [state, setState] = useState({ loading: true, html: null, error: null, path: null })
      useEffect(() => {
        let cancelled = false
        setState({ loading: true, html: null, error: null, path: null })
        ;(async () => {
          try {
            const payload = await request(`project/readme?project=${encodeURIComponent(project.name)}`)
            const { marked, purify } = await loadMarkdownRenderer()
            const raw = marked.parse(payload.content, { gfm: true, breaks: false })
            const clean = purify.sanitize(raw)
            const html = rewriteAssetUrls(clean, project.name, payload.path)
            if (!cancelled) setState({ loading: false, html, error: null, path: payload.path })
          } catch (problem) {
            if (!cancelled) {
              setState({
                loading: false,
                html: null,
                error: problem instanceof Error ? problem.message : 'README 读取失败，请重试',
                path: null,
              })
            }
          }
        })()
        return () => {
          cancelled = true
        }
      }, [project.name])
      if (state.loading) return h('div', { className: 'mpp-readme-state' }, '正在读取 README…')
      if (state.error !== null) {
        return h('div', { className: 'mpp-readme-state' }, state.error, '。补一份 README.md 后重试。')
      }
      return h(
        'div',
        { className: 'mpp-readme-wrap' },
        h('div', { className: 'mpp-readme-path' }, state.path),
        h('article', { className: 'mpp-readme', dangerouslySetInnerHTML: { __html: state.html } }),
      )
    }

    function taskDepths(tasks) {
      const byId = new Map(tasks.map((task) => [task.id, task]))
      const depth = new Map()
      const visiting = new Set()
      const resolve = (id) => {
        if (depth.has(id)) return depth.get(id)
        if (visiting.has(id)) return 0
        const task = byId.get(id)
        if (task === undefined) return 0
        visiting.add(id)
        const parents = task.deps.filter((dep) => byId.has(dep))
        const value = parents.length === 0 ? 0 : Math.max(...parents.map((dep) => resolve(dep) + 1))
        visiting.delete(id)
        depth.set(id, value)
        return value
      }
      for (const task of tasks) resolve(task.id)
      return depth
    }

    function TaskBoard({ tasks, selectedId, onSelect }) {
      const contentRef = useRef(null)
      const cardRefs = useRef(new Map())
      const [edges, setEdges] = useState([])
      const [size, setSize] = useState({ width: 0, height: 0 })

      const layers = useMemo(() => {
        const depth = taskDepths(tasks)
        const max = tasks.reduce((value, task) => Math.max(value, depth.get(task.id) ?? 0), 0)
        const list = []
        for (let index = 0; index <= max; index += 1) {
          list.push({ index, tasks: tasks.filter((task) => (depth.get(task.id) ?? 0) === index) })
        }
        return list
      }, [tasks])

      const measure = useCallback(() => {
        const content = contentRef.current
        if (content === null) return
        const base = content.getBoundingClientRect()
        const boxes = new Map()
        for (const [id, element] of cardRefs.current) {
          if (element === null) continue
          const rect = element.getBoundingClientRect()
          boxes.set(id, { x: rect.left - base.left, y: rect.top - base.top, w: rect.width, h: rect.height })
        }
        const links = []
        for (const task of tasks) {
          for (const dep of task.deps) {
            const from = boxes.get(dep)
            const to = boxes.get(task.id)
            if (from === undefined || to === undefined) continue
            links.push({ key: `${dep}-${task.id}`, x1: from.x + from.w, y1: from.y + from.h / 2, x2: to.x, y2: to.y + to.h / 2 })
          }
        }
        setEdges(links)
        setSize({ width: content.scrollWidth, height: content.scrollHeight })
      }, [tasks])

      useLayoutEffect(() => {
        measure()
        const content = contentRef.current
        const observer = new ResizeObserver(() => measure())
        if (content !== null) observer.observe(content)
        window.addEventListener('resize', measure)
        return () => {
          observer.disconnect()
          window.removeEventListener('resize', measure)
        }
      }, [measure, tasks])

      return h(
        'div',
        { className: 'mpp-board-scroll' },
        h(
          'div',
          { className: 'mpp-board-content', ref: contentRef },
          h(
            'svg',
            { className: 'mpp-board-edges', width: size.width, height: size.height, 'aria-hidden': 'true' },
            edges.map((edge) =>
              h('path', {
                key: edge.key,
                d: `M ${edge.x1} ${edge.y1} C ${edge.x1 + 48} ${edge.y1}, ${edge.x2 - 48} ${edge.y2}, ${edge.x2} ${edge.y2}`,
                className: 'mpp-board-edge',
              }),
            ),
          ),
          layers.map((layer) =>
            h(
              'div',
              { className: 'mpp-board-col', key: layer.index },
              h(
                'div',
                { className: 'mpp-board-col-head' },
                h('span', null, layer.index === 0 ? '起点' : `第 ${layer.index + 1} 层`),
                h('span', { className: 'mpp-board-col-count' }, layer.tasks.length),
              ),
              h(
                'div',
                { className: 'mpp-board-stack' },
                layer.tasks.map((task) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      key: task.id,
                      ref: (element) => {
                        if (element === null) cardRefs.current.delete(task.id)
                        else cardRefs.current.set(task.id, element)
                      },
                      className: `mpp-node mpp-node-${task.status}${task.id === selectedId ? ' mpp-node-selected' : ''}`,
                      onClick: () => onSelect(task.id),
                    },
                    h(
                      'div',
                      { className: 'mpp-node-head' },
                      h('span', { className: 'mpp-node-id' }, task.id),
                      h('span', { className: `mpp-node-status mpp-node-status-${task.status}` }, TASK_STATUS_TEXT[task.status]),
                    ),
                    h('div', { className: 'mpp-node-title' }, task.title),
                    h(
                      'div',
                      { className: 'mpp-node-meta' },
                      task.deps.length === 0 ? '无前置' : `依赖 ${task.deps.join(' · ')}`,
                      task.owner === '' ? null : ` · ${task.owner}`,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      )
    }

    function BoardDetail({ task, tasks, onUpdate }) {
      if (task === undefined) {
        return h('div', { className: 'mpp-board-detail mpp-board-detail-empty' }, '点一张任务卡片查看详情')
      }
      const deps = task.deps.map((id) => tasks.find((item) => item.id === id)).filter((item) => item !== undefined)
      const dependents = tasks.filter((item) => item.deps.includes(task.id))
      return h(
        'div',
        { className: 'mpp-board-detail' },
        h(
          'div',
          { className: 'mpp-board-detail-head' },
          h('span', { className: 'mpp-node-id' }, task.id),
          h('span', { className: 'mpp-board-detail-title' }, task.title),
          h('span', { className: `mpp-node-status mpp-node-status-${task.status}` }, TASK_STATUS_TEXT[task.status]),
          h(
            'div',
            { className: 'mpp-board-detail-actions' },
            task.status === 'todo' || task.status === 'blocked'
              ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: () => onUpdate(task, 'doing') }, '开始')
              : null,
            task.status !== 'done' ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: () => onUpdate(task, 'done') }, '完成') : null,
            task.status !== 'done' && task.status !== 'blocked'
              ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: () => onUpdate(task, 'blocked') }, '阻塞')
              : null,
            task.status === 'done'
              ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: () => onUpdate(task, 'todo') }, '重新打开')
              : null,
          ),
        ),
        task.description === '' ? null : h('div', { className: 'mpp-board-detail-desc' }, task.description),
        h(
          'div',
          { className: 'mpp-board-detail-meta' },
          deps.length === 0 ? '无前置任务' : `前置：${deps.map((item) => `${item.id} ${item.title}`).join('、')}`,
          dependents.length === 0 ? ' · 无后续任务' : ` · 后续：${dependents.map((item) => item.id).join('、')}`,
        ),
        Array.isArray(task.acceptance) && task.acceptance.length > 0
          ? h('ul', { className: 'mpp-task-accept' }, task.acceptance.map((line) => h('li', { key: line }, line)))
          : null,
        Array.isArray(task.notes) && task.notes.length > 0
          ? h('div', { className: 'mpp-task-note' }, task.notes[task.notes.length - 1].text)
          : null,
      )
    }

    function ProgressBar({ percent }) {
      return h(
        'div',
        { className: 'mpp-progress', role: 'progressbar', 'aria-valuenow': percent, 'aria-valuemin': 0, 'aria-valuemax': 100 },
        h('span', { className: 'mpp-progress-fill', style: { width: `${Math.max(percent > 0 ? 3 : 0, percent)}%` } }),
      )
    }

    function TaskRow({ task, all, onUpdate }) {
      const deps = task.deps.map((id) => all.find((item) => item.id === id)).filter((item) => item !== undefined)
      return h(
        'div',
        { className: `mpp-task mpp-task-${task.status}` },
        h(
          'div',
          { className: 'mpp-task-head' },
          h('span', { className: 'mpp-task-id' }, task.id),
          h('span', { className: 'mpp-task-title' }, task.title),
          h('span', { className: `mpp-task-status mpp-task-status-${task.status}` }, TASK_STATUS_TEXT[task.status]),
        ),
        task.description === '' ? null : h('p', { className: 'mpp-task-desc' }, task.description),
        deps.length === 0
          ? null
          : h(
              'div',
              { className: 'mpp-task-deps' },
              '依赖：',
              deps.map((dep) => h('span', { key: dep.id, className: `mpp-dep mpp-dep-${dep.status}` }, `${dep.id} ${dep.title}`)),
            ),
        Array.isArray(task.acceptance) && task.acceptance.length > 0
          ? h('ul', { className: 'mpp-task-accept' }, task.acceptance.map((line) => h('li', { key: line }, line)))
          : null,
        Array.isArray(task.notes) && task.notes.length > 0
          ? h('div', { className: 'mpp-task-note' }, task.notes[task.notes.length - 1].text)
          : null,
        h(
          'div',
          { className: 'mpp-task-actions' },
          task.status === 'todo' || task.status === 'blocked'
            ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: () => onUpdate(task, 'doing') }, '开始')
            : null,
          task.status !== 'done' ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: () => onUpdate(task, 'done') }, '完成') : null,
          task.status !== 'done' && task.status !== 'blocked'
            ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: () => onUpdate(task, 'blocked') }, '阻塞')
            : null,
          task.status === 'done' ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: () => onUpdate(task, 'todo') }, '重新打开') : null,
        ),
      )
    }

    function TasksPanel({ project, onUpdate, onGenerate, onSync, syncing }) {
      const [view, setView] = useState('board')
      const [selectedId, setSelectedId] = useState(null)
      if (project.tasks === null) {
        return h(
          'div',
          { className: 'mpp-tab-empty' },
          h('div', { className: 'mpp-empty-title' }, '还没有任务规划'),
          h('p', { className: 'mpp-empty-hint' }, '让 AI 读一遍 README 和目录，拆出带依赖和验收标准的任务；也可以自己写。'),
          h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: onGenerate }, '让 AI 拆任务'),
        )
      }
      const tasks = project.tasks.tasks
      const summary = project.tasks.summary
      const selected = tasks.find((task) => task.id === selectedId) ?? tasks[0]
      const groups = [
        ['doing', '进行中'],
        ['todo', '待办'],
        ['blocked', '阻塞'],
        ['done', '已完成'],
      ]
        .map(([status, label]) => ({ status, label, items: tasks.filter((task) => task.status === status) }))
        .filter((group) => group.items.length > 0)
      return h(
        'div',
        { className: 'mpp-tasks' },
        h(
          'div',
          { className: 'mpp-task-summary' },
          h(
            'div',
            { className: 'mpp-task-summary-head' },
            h('span', { className: 'mpp-task-percent' }, `${summary.percent}%`),
            h('span', { className: 'mpp-muted' }, `${summary.done}/${summary.total} 完成 · ${summary.doing} 进行中 · ${summary.blocked} 阻塞`),
            h(
              'div',
              { className: 'mpp-view-toggle' },
              [
                ['board', '看板'],
                ['list', '列表'],
              ].map(([key, label]) =>
                h(
                  'button',
                  {
                    type: 'button',
                    key,
                    className: `mpp-filter${view === key ? ' mpp-filter-active' : ''}`,
                    onClick: () => setView(key),
                  },
                  label,
                ),
              ),
            ),
            h(
              'button',
              { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: onSync, disabled: syncing, title: '重写协议说明和命令行' },
              syncing ? '同步中…' : '同步协议',
            ),
          ),
          h(ProgressBar, { percent: summary.percent }),
          summary.next === null
            ? null
            : h('div', { className: 'mpp-task-next' }, `下一个可开始：${summary.next} ${tasks.find((task) => task.id === summary.next)?.title ?? ''}`),
        ),
        view === 'board'
          ? h(
              'div',
              { className: 'mpp-board-area' },
              h(TaskBoard, { tasks, selectedId: selected?.id ?? null, onSelect: setSelectedId }),
              h(BoardDetail, { task: selected, tasks, onUpdate }),
            )
          : groups.map((group) =>
              h(
                'div',
                { className: 'mpp-task-group', key: group.status },
                h('div', { className: 'mpp-task-group-head' }, `${group.label} ${group.items.length}`),
                group.items.map((task) => h(TaskRow, { key: task.id, task, all: tasks, onUpdate })),
              ),
            ),
      )
    }

    const ACTION_LABELS = {
      list_files: '列目录',
      read_file: '读文件',
      write_doc: '写文档',
      init_plan: '写入任务规划',
      update_task: '更新任务',
      create_project: '新建项目',
      list_vaults: '检测知识库',
      connect_obsidian: '连接知识库',
    }

    function normalizeDisplay(text) {
      const parts = String(text ?? '').split(/(```[\s\S]*?```)/)
      return parts
        .map((part, index) => (index % 2 === 1 ? part : part.replace(/\\n/g, '\n').replace(/\\t/g, '\t')))
        .join('')
        .replace(/\n{3,}/g, '\n\n')
    }

    function Markdown({ text }) {
      const [html, setHtml] = useState(null)
      useEffect(() => {
        let cancelled = false
        loadMarkdownRenderer()
          .then(({ marked, purify }) => {
            if (!cancelled) setHtml(purify.sanitize(marked.parse(normalizeDisplay(text), { gfm: true, breaks: true })))
          })
          .catch(() => undefined)
        return () => {
          cancelled = true
        }
      }, [text])
      if (html === null) return h('div', { className: 'mpp-chat-plain' }, normalizeDisplay(text))
      return h('div', { className: 'mpp-chat-md', dangerouslySetInnerHTML: { __html: html } })
    }

    function StreamingMarkdown({ text }) {
      const [html, setHtml] = useState(null)
      useEffect(() => {
        let cancelled = false
        const timer = setTimeout(() => {
          loadMarkdownRenderer()
            .then(({ marked, purify }) => {
              if (!cancelled) setHtml(purify.sanitize(marked.parse(normalizeDisplay(text), { gfm: true, breaks: true })))
            })
            .catch(() => undefined)
        }, 120)
        return () => {
          cancelled = true
          clearTimeout(timer)
        }
      }, [text])
      if (html === null) return h('div', { className: 'mpp-chat-plain' }, normalizeDisplay(text))
      return h('div', { className: 'mpp-chat-md mpp-chat-md-stream', dangerouslySetInnerHTML: { __html: html } })
    }

    function QuestionCard({ ask, onSubmit }) {
      const [answers, setAnswers] = useState(() => ({}))
      const [custom, setCustom] = useState(() => ({}))
      const [submitting, setSubmitting] = useState(false)
      const [error, setError] = useState(null)
      const [localAnswers, setLocalAnswers] = useState(null)
      const answered = (ask.answers !== null && ask.answers !== undefined) || localAnswers !== null
      const shownAnswers = ask.answers ?? localAnswers ?? {}

      const toggle = (question, label) => {
        if (answered) return
        setAnswers((current) => {
          const previous = current[question.id]
          if (question.multiSelect) {
            const list = Array.isArray(previous) ? previous : []
            return { ...current, [question.id]: list.includes(label) ? list.filter((item) => item !== label) : [...list, label] }
          }
          return { ...current, [question.id]: label }
        })
      }

      const submit = async () => {
        const values = {}
        for (const question of ask.questions) {
          const picked = answers[question.id]
          const typed = (custom[question.id] ?? '').trim()
          const value = typed !== '' ? typed : Array.isArray(picked) ? picked : picked ?? ''
          if (value === '' || (Array.isArray(value) && value.length === 0)) {
            setError(`还有问题没有回答：${question.question}`)
            return
          }
          values[question.id] = value
        }
        setSubmitting(true)
        setError(null)
        try {
          await onSubmit(ask.questionId, values)
          setLocalAnswers(values)
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '提交失败，请重试')
        } finally {
          setSubmitting(false)
        }
      }

      const summary = (question) => {
        const value = shownAnswers[question.id]
        if (value === undefined || value === null || value === '') return '（未回答）'
        return Array.isArray(value) ? value.join('、') : String(value)
      }

      if (answered) {
        return h(
          'details',
          { className: 'mpp-question mpp-question-done' },
          h('summary', null, `已确认 ${ask.questions.length} 个问题`),
          ask.questions.map((question) =>
            h('div', { className: 'mpp-q-summary', key: question.id }, `${question.question} → ${summary(question)}`),
          ),
        )
      }

      const renderAnswer = (question) => {
        const value = shownAnswers[question.id]
        if (value === undefined) return null
        return h('div', { className: 'mpp-q-answered' }, `已答：${Array.isArray(value) ? value.join('、') : value}`)
      }

      return h(
        'div',
        { className: 'mpp-question' },
        h('div', { className: 'mpp-question-title' }, answered ? '已确认' : '需要你确认'),
        ask.questions.map((question) =>
          h(
            'div',
            { className: 'mpp-q', key: question.id },
            question.header === '' ? null : h('div', { className: 'mpp-q-header' }, question.header),
            h('div', { className: 'mpp-q-text' }, question.question),
            h(
              'div',
              { className: 'mpp-q-options' },
              question.options.map((option) => {
                const picked = answers[question.id]
                const active = Array.isArray(picked) ? picked.includes(option.label) : picked === option.label
                return h(
                  'button',
                  {
                    type: 'button',
                    key: option.label,
                    className: `mpp-q-option${active ? ' mpp-q-option-active' : ''}`,
                    onClick: () => toggle(question, option.label),
                    disabled: answered,
                  },
                  h('span', { className: 'mpp-q-option-label' }, option.label),
                  option.description === '' ? null : h('span', { className: 'mpp-q-option-desc' }, option.description),
                )
              }),
            ),
            answered
              ? renderAnswer(question)
              : h('input', {
                  className: 'mpp-input mpp-q-custom',
                  placeholder: '其他回答（可选）',
                  value: custom[question.id] ?? '',
                  onChange: (event) => setCustom((current) => ({ ...current, [question.id]: event.target.value })),
                }),
          ),
        ),
        answered
          ? null
          : h(
              'div',
              { className: 'mpp-question-actions' },
              error === null ? null : h('span', { className: 'mpp-error' }, error),
              h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: submit, disabled: submitting }, submitting ? '提交中…' : '提交回答'),
            ),
      )
    }

    function FailureCard({ failure, onRetry }) {
      return h(
        'div',
        { className: 'mpp-failure' },
        h('div', { className: 'mpp-failure-title' }, '这次没有完成'),
        h('div', { className: 'mpp-failure-reason' }, failure.reason),
        Array.isArray(failure.writes) && failure.writes.length > 0
          ? h('div', { className: 'mpp-failure-writes' }, `已写入：${failure.writes.join('、')}`)
          : h('div', { className: 'mpp-failure-writes' }, '没有写入任何文件'),
        onRetry === undefined ? null : h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: onRetry }, '重试本步'),
      )
    }

    function ActionCard({ action }) {
      const [open, setOpen] = useState(false)
      const status = action.status ?? (action.ok === false ? 'bad' : 'ok')
      const label = ACTION_LABELS[action.name] ?? action.name
      return h(
        'div',
        { className: `mpp-tool mpp-tool-${status}` },
        h(
          'button',
          { type: 'button', className: 'mpp-tool-head', onClick: () => setOpen((value) => !value) },
          status === 'running' ? h('span', { className: 'mpp-spinner' }) : h('span', { className: 'mpp-tool-dot' }),
          h('span', { className: 'mpp-tool-name' }, label),
          h('span', { className: 'mpp-tool-summary' }, action.summary ?? ''),
          h('span', { className: 'mpp-tool-state' }, status === 'running' ? '进行中' : status === 'bad' ? '失败' : '完成'),
        ),
        open && action.text
          ? h('pre', { className: 'mpp-tool-body' }, action.text)
          : status === 'bad' && action.text
            ? h('pre', { className: 'mpp-tool-body' }, action.text)
            : null,
      )
    }

    function SavedAsk({ ask }) {
      return h(
        'details',
        { className: 'mpp-question mpp-question-done' },
        h('summary', null, `已确认 ${ask.questions.length} 个问题`),
        ask.questions.map((question) =>
          h(
            'div',
            { className: 'mpp-q-summary', key: question.id },
            `${question.question} → ${(() => {
              const value = ask.answers?.[question.id]
              if (value === undefined || value === null || value === '') return '（未回答）'
              return Array.isArray(value) ? value.join('、') : String(value)
            })()}`,
          ),
        ),
      )
    }

    function AssistantMessage({ message, onRetry }) {
      return h(
        'div',
        { className: 'mpp-chat-msg mpp-chat-assistant' },
        h(
          'div',
          { className: 'mpp-chat-bubble' },
          message.thinking
            ? h(
                'details',
                { className: 'mpp-think' },
                h('summary', null, `思考过程（${message.thinking.length} 字）`),
                h('div', { className: 'mpp-think-body' }, message.thinking),
              )
            : null,
          Array.isArray(message.actions) && message.actions.length > 0
            ? h('div', { className: 'mpp-tools' }, message.actions.map((action, index) => h(ActionCard, { key: index, action })))
            : null,
          message.text ? h(Markdown, { text: message.text }) : null,
          Array.isArray(message.asks) && message.asks.length > 0
            ? h('div', { className: 'mpp-asks' }, message.asks.map((ask, index) => h(SavedAsk, { key: index, ask })))
            : null,
          message.failure ? h(FailureCard, { failure: message.failure, onRetry }) : null,
        ),
      )
    }

    function LiveMessage({ live, onAnswer }) {
      if (live === null) return null
      const hasContent = live.thinking !== '' || live.text !== '' || live.actions.length > 0 || live.asks.length > 0
      if (!hasContent) return null
      return h(
        'div',
        { className: 'mpp-chat-msg mpp-chat-assistant' },
        h(
          'div',
          { className: 'mpp-chat-bubble' },
          live.thinking !== ''
            ? h(
                'details',
                { className: 'mpp-think', open: true },
                h('summary', null, '思考过程'),
                h('div', { className: 'mpp-think-body' }, live.thinking),
              )
            : null,
          live.actions.length > 0
            ? h('div', { className: 'mpp-tools' }, live.actions.map((action, index) => h(ActionCard, { key: index, action })))
            : null,
          live.text !== '' ? h(StreamingMarkdown, { text: live.text }) : null,
          live.notice
            ? h('div', { className: 'mpp-chat-activity' }, h('span', { className: 'mpp-spinner' }), live.notice)
            : null,
          live.asks.length > 0
            ? h(
                'div',
                { className: 'mpp-asks' },
                live.asks.map((ask, index) =>
                  h(QuestionCard, { key: ask.questionId ?? index, ask, onSubmit: onAnswer }),
                ),
              )
            : null,
        ),
      )
    }

    function ChatDrawer({ project, messages, live, busy, onSend, onStop, onAnswer, onRetry, onResizeStart, onClose, onClear, models, modelChoice, onModelChange, prices, onSavePrice, sessionUsage }) {
      const [text, setText] = useState('')
      const [priceOpen, setPriceOpen] = useState(false)
      const [priceInput, setPriceInput] = useState('')
      const [priceOutput, setPriceOutput] = useState('')
      const [priceSaving, setPriceSaving] = useState(false)
      const [priceError, setPriceError] = useState(null)
      const logRef = useRef(null)
      const targetModel = modelChoice ?? models?.current ?? null
      const priceKey = targetModel === null ? null : `${targetModel.provider}/${targetModel.model}`
      const price = priceKey === null ? null : prices[priceKey] ?? null
      const sessionTotal = { ...sessionUsage }
      if (live !== null && live.usage !== null && live.usage !== undefined) {
        for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
          if (Number.isFinite(live.usage[key])) sessionTotal[key] += live.usage[key]
        }
      }
      const cost = price === null ? null : estimateCost(sessionTotal, price)
      useEffect(() => {
        if (!priceOpen) return
        setPriceInput(price === null ? '' : String(price.input))
        setPriceOutput(price === null ? '' : String(price.output))
      }, [priceOpen, priceKey])
      const savePrice = async () => {
        setPriceSaving(true)
        setPriceError(null)
        try {
          await onSavePrice(Number(priceInput), Number(priceOutput))
          setPriceOpen(false)
        } catch (problem) {
          setPriceError(problem instanceof Error ? problem.message : '保存失败，请重试')
        } finally {
          setPriceSaving(false)
        }
      }
      const stick = useRef(true)
      const [atBottom, setAtBottom] = useState(true)
      useEffect(() => {
        if (stick.current && logRef.current !== null) logRef.current.scrollTop = logRef.current.scrollHeight
      }, [messages, live, busy])
      const onLogScroll = () => {
        const element = logRef.current
        if (element === null) return
        const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 48
        stick.current = nearBottom
        setAtBottom(nearBottom)
      }
      const jumpToBottom = () => {
        const element = logRef.current
        if (element === null) return
        element.scrollTop = element.scrollHeight
        stick.current = true
        setAtBottom(true)
      }
      const submit = () => {
        const value = text.trim()
        if (value === '' || busy) return
        setText('')
        onSend(value)
      }
      const onKeyDown = (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          submit()
        }
      }
      return h(
        'aside',
        { className: 'mpp-chat' },
        h('div', { className: 'mpp-resizer mpp-resizer-left', onPointerDown: onResizeStart, title: '拖动调整宽度' }),
        h(
          'div',
          { className: 'mpp-chat-head' },
          h(
            'div',
            { className: 'mpp-chat-title' },
            'AI 助手',
            h('span', { className: 'mpp-muted' }, project === null ? '未绑定项目' : project.title),
          ),
          h(
            'div',
            { className: 'mpp-chat-head-actions' },
            h('button', { type: 'button', className: 'mpp-icon-btn', onClick: onClear, title: '清空对话' }, '清空'),
            h('button', { type: 'button', className: 'mpp-icon-btn', onClick: onClose, title: '收起' }, '收起'),
          ),
        ),
        h(
          'div',
          { className: 'mpp-chat-model' },
          h(
            'select',
            {
              className: 'mpp-input mpp-model-select',
              value: modelChoice === null ? '' : `${modelChoice.provider}|${modelChoice.model}`,
              onChange: (event) => {
                const value = event.target.value
                if (value === '') {
                  onModelChange(null)
                  return
                }
                const index = value.indexOf('|')
                onModelChange({ provider: value.slice(0, index), model: value.slice(index + 1) })
              },
            },
            h('option', { value: '' }, models?.current ? `默认 · ${models.current.model}` : '默认模型'),
            (models?.models ?? []).map((item) =>
              h('option', { key: `${item.provider}/${item.model}`, value: `${item.provider}|${item.model}` }, `${item.providerName} · ${item.label}`),
            ),
          ),
          h('button', { type: 'button', className: 'mpp-icon-btn', onClick: () => setPriceOpen((value) => !value), title: '设置当前模型单价' }, '单价'),
        ),
        h(
          'div',
          { className: 'mpp-chat-log', ref: logRef, onScroll: onLogScroll },
          messages.length === 0 && (live === null || (live.text === '' && live.thinking === '' && live.actions.length === 0))
            ? h(
                'div',
                { className: 'mpp-chat-hint' },
                '让它读项目、补文档、拆任务。改动会直接写进 docs/plan 和 AGENTS.md，不会覆盖已有文件。',
              )
            : messages.map((message, index) => {
                if (message.role === 'user') {
                  return h('div', { className: 'mpp-chat-msg mpp-chat-user', key: index }, h('div', { className: 'mpp-chat-bubble' }, message.text))
                }
                if (message.role === 'error') return h('div', { className: 'mpp-chat-error', key: index }, message.text)
                return h(AssistantMessage, { key: index, message, onRetry })
              }),
          h(LiveMessage, { live, onAnswer }),
          busy && (live === null || (live.text === '' && live.thinking === '' && live.actions.length === 0))
            ? h('div', { className: 'mpp-chat-activity' }, h('span', { className: 'mpp-spinner' }), '正在思考…')
            : null,
        ),
        atBottom
          ? null
          : h('button', { type: 'button', className: 'mpp-chat-jump', onClick: jumpToBottom }, '↓ 回到底部'),
        h(
          'div',
          { className: 'mpp-chat-usage' },
          h(
            'span',
            null,
            `输入 ${formatTokens(sessionTotal.inputTokens)} · 输出 ${formatTokens(sessionTotal.outputTokens)} · 缓存 ${formatTokens(sessionTotal.cacheReadTokens)}`,
          ),
          cost === null
            ? h('span', { className: 'mpp-muted' }, '未设置单价')
            : h('span', { className: 'mpp-chat-cost' }, `≈ ¥${cost.toFixed(4)}`),
        ),
        priceOpen
          ? h(
              'div',
              { className: 'mpp-chat-price' },
              h('span', { className: 'mpp-field-hint' }, `${targetModel === null ? '当前模型' : targetModel.model} 单价（元/百万 token）`),
              h('input', {
                className: 'mpp-input',
                type: 'number',
                min: '0',
                step: '0.0001',
                placeholder: '输入',
                value: priceInput,
                onChange: (event) => setPriceInput(event.target.value),
              }),
              h('input', {
                className: 'mpp-input',
                type: 'number',
                min: '0',
                step: '0.0001',
                placeholder: '输出',
                value: priceOutput,
                onChange: (event) => setPriceOutput(event.target.value),
              }),
              h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: savePrice, disabled: priceSaving }, priceSaving ? '保存中…' : '保存'),
              priceError === null ? null : h('span', { className: 'mpp-error' }, priceError),
            )
          : null,
        h(
          'div',
          { className: 'mpp-chat-input' },
          h('textarea', {
            className: 'mpp-input mpp-textarea',
            value: text,
            rows: 2,
            placeholder: '描述要做的功能，或粘贴需求文档…',
            onChange: (event) => setText(event.target.value),
            onKeyDown,
          }),
          h(
            'div',
            { className: 'mpp-chat-input-actions' },
            busy ? h('button', { type: 'button', className: 'mpp-btn mpp-btn-small', onClick: onStop }, '停止生成') : null,
            h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: submit, disabled: busy || text.trim() === '' }, busy ? '生成中…' : '发送'),
          ),
        ),
      )
    }


    function ProjectsPanel() {
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState(null)
      const [selected, setSelected] = useState(null)
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('all')
      const [editing, setEditing] = useState(false)
      const [creating, setCreating] = useState(false)
      const [groupDialog, setGroupDialog] = useState(null)
      const [dragName, setDragName] = useState(null)
      const [dropHint, setDropHint] = useState(null)
      const [tab, setTab] = useState('overview')
      const [chatOpen, setChatOpen] = useState(false)
      const [listWidth, setListWidth] = useState(() => {
        const value = Number(localStorage.getItem('mpp-list-width'))
        return Number.isFinite(value) && value >= 220 ? Math.min(560, value) : 300
      })
      const [chatWidth, setChatWidth] = useState(() => {
        const value = Number(localStorage.getItem('mpp-chat-width'))
        return Number.isFinite(value) && value >= 300 ? Math.min(720, value) : 380
      })
      const [chatMessages, setChatMessages] = useState([])
      const [chatBusy, setChatBusy] = useState(false)
      const [chatLive, setChatLive] = useState(null)
      const [models, setModels] = useState(null)
      const [modelChoice, setModelChoice] = useState(() => {
        try {
          const raw = localStorage.getItem('mpp-chat-model')
          return raw === null ? null : JSON.parse(raw)
        } catch {
          return null
        }
      })
      const [prices, setPrices] = useState({})
      const modelsLoaded = useRef(false)
      const chatAbort = useRef(null)
      const lastUser = useRef(null)

      useEffect(() => {
        if (!chatOpen || modelsLoaded.current) return undefined
        modelsLoaded.current = true
        request('models')
          .then((payload) => setModels(payload))
          .catch(() => setModels({ current: null, models: [] }))
        request('settings')
          .then((payload) => setPrices(payload.settings?.prices ?? {}))
          .catch(() => undefined)
        return undefined
      }, [chatOpen])

      useEffect(() => {
        try {
          if (modelChoice === null) localStorage.removeItem('mpp-chat-model')
          else localStorage.setItem('mpp-chat-model', JSON.stringify(modelChoice))
        } catch {
          /* 忽略存储失败 */
        }
      }, [modelChoice])

      useEffect(() => {
        try {
          localStorage.setItem('mpp-list-width', String(listWidth))
        } catch {
          /* 忽略存储失败 */
        }
      }, [listWidth])

      useEffect(() => {
        try {
          localStorage.setItem('mpp-chat-width', String(chatWidth))
        } catch {
          /* 忽略存储失败 */
        }
      }, [chatWidth])

      const startResize = (kind) => (event) => {
        event.preventDefault()
        const startX = event.clientX
        const startWidth = kind === 'list' ? listWidth : chatWidth
        const onMove = (moveEvent) => {
          const delta = kind === 'list' ? moveEvent.clientX - startX : startX - moveEvent.clientX
          if (kind === 'list') setListWidth(Math.max(220, Math.min(560, startWidth + delta)))
          else setChatWidth(Math.max(300, Math.min(720, startWidth + delta)))
        }
        const onUp = () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          document.body.style.cursor = ''
          document.body.style.userSelect = ''
        }
        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
      }
      const [syncing, setSyncing] = useState(false)
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [setupDismissed, setSetupDismissed] = useState(false)
      const [notice, setNotice] = useState(null)
      const fileRef = useRef(null)
      const noticeTimer = useRef(undefined)
      const chatLoadedFor = useRef(null)

      const flash = useCallback((message) => {
        setNotice(message)
        if (noticeTimer.current !== undefined) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => setNotice(null), 2600)
      }, [])

      useEffect(() => () => {
        if (noticeTimer.current !== undefined) clearTimeout(noticeTimer.current)
      }, [])

      const load = useCallback(async (force) => {
        setLoading(true)
        setError(null)
        try {
          const payload = force === true ? await post('refresh', {}) : await request(`overview?refresh=${force === true ? 1 : 0}`)
          setData(payload)
          setSelected((current) => {
            if (current !== null && payload.projects.some((item) => item.name === current)) return current
            return payload.projects.length > 0 ? payload.projects[0].name : null
          })
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '加载失败，请检查项目根目录是否存在后重试')
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        load(false)
      }, [load])

      const projects = data === null ? [] : data.projects
      const groups = data === null ? [] : data.groups
      const visible = useMemo(() => {
        const keyword = query.trim().toLowerCase()
        return projects.filter((project) => {
          if (filter !== 'all' && project.status !== filter) return false
          if (filter === 'linked' && project.vault === null) return false
          if (filter === 'manual' && !project.hasManual) return false
          if (keyword === '') return true
          const haystack = [
            project.name,
            project.title,
            project.summary ?? '',
            project.category,
            ...project.tags,
            ...project.stack.map((group) => group.items.map((item) => item.name)).flat(),
          ]
            .join(' ')
            .toLowerCase()
          return haystack.includes(keyword)
        })
      }, [projects, query, filter])

      const sections = useMemo(() => {
        const buckets = new Map()
        for (const group of groups) buckets.set(group.id, { id: group.id, name: group.name, projects: [] })
        const ungrouped = { id: null, name: '未分组', projects: [] }
        for (const project of visible) {
          const bucket = project.groupId !== null && buckets.has(project.groupId) ? buckets.get(project.groupId) : ungrouped
          bucket.projects.push(project)
        }
        const list = groups.map((group) => buckets.get(group.id))
        if (ungrouped.projects.length > 0 || groups.length === 0) list.push(ungrouped)
        return list.filter((section) => section !== undefined)
      }, [visible, groups])

      const current = visible.find((project) => project.name === selected) ?? projects.find((project) => project.name === selected) ?? null

      const reorder = useCallback(
        async (draggedName, target) => {
          if (data === null) return
          const dragged = data.projects.find((project) => project.name === draggedName)
          if (dragged === undefined) return
          const names = data.projects.map((project) => project.name).filter((name) => name !== draggedName)
          let insertAt = names.length
          let nextGroupId
          if (target.kind === 'row') {
            const targetProject = data.projects.find((project) => project.name === target.name)
            if (targetProject === undefined) return
            const index = names.indexOf(target.name)
            insertAt = target.position === 'after' ? index + 1 : index
            nextGroupId = targetProject.groupId
          } else {
            nextGroupId = target.id
            const members = data.projects.filter((project) => project.groupId === target.id && project.name !== draggedName)
            if (members.length > 0) insertAt = names.indexOf(members[members.length - 1].name) + 1
          }
          names.splice(Math.max(0, Math.min(insertAt, names.length)), 0, draggedName)

          const reordered = new Map(names.map((name, index) => [name, index]))
          const optimistic = {
            ...data,
            projects: data.projects
              .map((project) => (project.name === draggedName ? { ...project, groupId: nextGroupId !== undefined ? nextGroupId : project.groupId } : project))
              .sort((left, right) => (reordered.get(left.name) ?? 0) - (reordered.get(right.name) ?? 0)),
          }
          setData(optimistic)
          try {
            if (nextGroupId !== undefined && nextGroupId !== dragged.groupId) {
              await post('project/group', { name: draggedName, groupId: nextGroupId })
            }
            setData(await post('order', { order: names }))
          } catch (problem) {
            setError(problem instanceof Error ? problem.message : '排序没有保存，请重试')
            load(false)
          }
        },
        [data, load],
      )

      const openFolder = useCallback(
        async (name) => {
          try {
            await post('project/open', { name })
            flash('已打开文件夹')
          } catch (problem) {
            setError(problem instanceof Error ? problem.message : '无法打开文件夹，请重试')
          }
        },
        [flash],
      )

      const openNote = useCallback(
        async (file) => {
          try {
            await post('project/note/open', { project: current === null ? '' : current.name, file })
          } catch (problem) {
            setError(problem instanceof Error ? problem.message : '无法打开笔记，请检查 Obsidian 是否已安装')
          }
        },
        [current],
      )

      const openVault = useCallback(async () => {
        try {
          await post('project/note/open', { project: current === null ? '' : current.name, file: '' })
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '无法打开知识库')
        }
      }, [current])

      const saveGroup = async (name) => {
        const next =
          groupDialog.mode === 'create'
            ? await post('group/create', { name })
            : await post('group/rename', { id: groupDialog.group.id, name })
        setData(next)
        setGroupDialog(null)
        flash(groupDialog.mode === 'create' ? '分组已创建' : '分组已重命名')
      }

      const deleteGroup = async (section) => {
        try {
          setData(await post('group/delete', { id: section.id }))
          flash('分组已删除，项目移到未分组')
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '删除失败，请重试')
        }
      }

      const saveAndReload = async () => {
        await load(true)
        setEditing(false)
        flash('已保存')
      }

      const createAndSelect = async (slug) => {
        setCreating(false)
        await load(true)
        const target = projects.find((project) => project.name === slug)
        setSelected(target === undefined ? slug : target.name)
        flash('项目已创建')
      }

      const currentName = current === null ? '' : current.name
      const setup = data === null ? null : data.setup
      const showSettings = settingsOpen || (setup !== null && setup.needed && !setupDismissed)
      const needsSetup = setup !== null && setup.needed
      const noProjects = data !== null && data.projects.length === 0 && query.trim() === '' && filter === 'all'

      const silentRefresh = useCallback(async () => {
        try {
          setData(await post('refresh', {}))
        } catch {
          /* 后台刷新失败时保留旧数据 */
        }
      }, [])

      const tasksVersionRef = useRef(null)
      useEffect(() => {
        const tick = async () => {
          if (typeof document !== 'undefined' && document.hidden) return
          try {
            const payload = await request('tasks/version')
            if (tasksVersionRef.current === null) {
              tasksVersionRef.current = payload.version
              return
            }
            if (payload.version !== tasksVersionRef.current) {
              tasksVersionRef.current = payload.version
              await silentRefresh()
            }
          } catch {
            /* 轮询失败下一轮再试 */
          }
        }
        const timer = setInterval(tick, 5000)
        return () => clearInterval(timer)
      }, [silentRefresh])

      const runTurn = useCallback(
        async (nextMessages, projectName) => {
          setChatBusy(true)
          setChatLive({ thinking: '', text: '', actions: [], asks: [], notice: '', usage: null })
          const controller = new AbortController()
          chatAbort.current = controller
          let live = { thinking: '', text: '', actions: [], asks: [], notice: '', usage: null }
          try {
            await streamChat(
              {
                project: projectName,
                model: modelChoice === null ? undefined : modelChoice,
                messages: nextMessages.map((message) => ({ role: message.role, text: message.text })),
              },
              (event) => {
                if (event.type === 'thinking') {
                  live = { ...live, thinking: live.thinking + event.text }
                  setChatLive(live)
                } else if (event.type === 'text') {
                  live = { ...live, text: live.text + event.text }
                  setChatLive(live)
                } else if (event.type === 'notice') {
                  live = { ...live, notice: event.text }
                  setChatLive(live)
                } else if (event.type === 'action-start') {
                  live = { ...live, actions: [...live.actions, { name: event.name, summary: event.summary, status: 'running' }] }
                  setChatLive(live)
                } else if (event.type === 'action-end') {
                  const actions = live.actions.map((action, index) =>
                    index === live.actions.length - 1 && action.status === 'running'
                      ? { ...action, status: event.ok ? 'ok' : 'bad', summary: event.summary, text: event.text }
                      : action,
                  )
                  live = { ...live, actions }
                  setChatLive(live)
                } else if (event.type === 'question') {
                  live = {
                    ...live,
                    notice: '',
                    asks: [...live.asks, { questionId: event.questionId, questions: event.questions, answers: null }],
                  }
                  setChatLive(live)
                } else if (event.type === 'question-end') {
                  live = {
                    ...live,
                    asks: live.asks.map((ask, index) => (index === live.asks.length - 1 ? { ...ask, answers: event.answers } : ask)),
                  }
                  setChatLive(live)
                } else if (event.type === 'usage') {
                  live = { ...live, usage: event.total ?? event.usage }
                  setChatLive(live)
                } else if (event.type === 'done') {
                  setChatMessages((prev) => [
                    ...prev,
                    {
                      role: 'assistant',
                      text: event.say === '' ? live.text : event.say,
                      thinking: live.thinking,
                      actions: live.actions,
                      asks: Array.isArray(event.asked) ? event.asked : live.asks,
                      usage: event.usage ?? live.usage,
                    },
                  ])
                } else if (event.type === 'failed') {
                  setChatMessages((prev) => [
                    ...prev,
                    {
                      role: 'assistant',
                      text: live.text,
                      thinking: live.thinking,
                      actions: live.actions,
                      asks: live.asks,
                      usage: event.usage ?? live.usage,
                      failure: { reason: event.reason, writes: event.writes ?? [] },
                    },
                  ])
                } else if (event.type === 'error') {
                  setChatMessages((prev) => [...prev, { role: 'error', text: event.message }])
                }
              },
              controller.signal,
            )
            await silentRefresh()
          } catch (problem) {
            const aborted = problem instanceof DOMException ? problem.name === 'AbortError' : false
            if (aborted) {
              if (live.text !== '' || live.thinking !== '' || live.actions.length > 0 || live.asks.length > 0) {
                setChatMessages((prev) => [
                  ...prev,
                  { role: 'assistant', text: live.text, thinking: live.thinking, actions: live.actions, asks: live.asks },
                ])
              }
            } else {
              setChatMessages((prev) => [
                ...prev,
                { role: 'error', text: problem instanceof Error ? problem.message : '对话失败，请重试' },
              ])
            }
          } finally {
            chatAbort.current = null
            setChatBusy(false)
            setChatLive(null)
          }
        },
        [silentRefresh, modelChoice],
      )

      const sendChat = useCallback(
        (text, options) => {
          const value = text.trim()
          if (value === '' || chatBusy) return undefined
          const projectName = options !== undefined && 'project' in options ? options.project : current === null ? null : current.name
          lastUser.current = { text: value, project: projectName }
          const nextMessages = [...chatMessages, { role: 'user', text: value }]
          setChatMessages(nextMessages)
          return runTurn(nextMessages, projectName)
        },
        [chatBusy, chatMessages, current, runTurn],
      )

      const retryLast = useCallback(() => {
        const last = lastUser.current
        if (last === null) return undefined
        const cleaned = chatMessages.filter((message) => !(message.role === 'assistant' && message.failure))
        setChatMessages(cleaned)
        return runTurn(cleaned, last.project)
      }, [chatMessages, runTurn])

      const answerQuestion = useCallback(async (questionId, answers) => {
        await post('chat/answer', { questionId, answers })
      }, [])

      const sessionUsage = useMemo(() => sumUsage(chatMessages), [chatMessages])

      const saveModelPrice = useCallback(
        async (input, output) => {
          const target = modelChoice ?? models?.current ?? null
          if (target === null) throw new Error('先选择一个模型')
          const result = await post('settings/price', { provider: target.provider, model: target.model, input, output })
          setPrices(result.prices ?? {})
          flash('单价已保存')
        },
        [modelChoice, models, flash],
      )

      const stopChat = useCallback(() => {
        chatAbort.current?.abort()
      }, [])

      useEffect(() => {
        if (!chatOpen || chatLoadedFor.current === currentName) return undefined
        chatLoadedFor.current = currentName
        let cancelled = false
        request(`chat/log?project=${encodeURIComponent(currentName)}`)
          .then((payload) => {
            if (!cancelled) setChatMessages(Array.isArray(payload.messages) ? payload.messages : [])
          })
          .catch(() => undefined)
        return () => {
          cancelled = true
        }
      }, [chatOpen, currentName])

      const updateTaskStatus = async (task, status) => {
        if (current === null) return
        try {
          const result = await post('task/update', { project: current.name, id: task.id, status })
          setData((prev) =>
            prev === null
              ? prev
              : { ...prev, projects: prev.projects.map((item) => (item.name === current.name ? { ...item, tasks: result.tasks } : item)) },
          )
          flash(`${task.id} 已更新`)
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '任务更新失败，请重试')
        }
      }

      const syncPlanFiles = async () => {
        if (current === null) return
        setSyncing(true)
        try {
          await post('plan/sync', { project: current.name })
          flash('协议文件已同步')
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : '同步失败，请重试')
        } finally {
          setSyncing(false)
        }
      }

      const generatePlan = () => {
        if (current === null) return
        setChatOpen(true)
        sendChat(
          `请先读这个项目的 README、目录结构和依赖清单，再把它拆成可执行的开发任务：每个任务要职责单一、写清前置依赖和可验证的验收标准，用 init_plan 写入任务规划。项目名：${current.name}`,
        )
      }

      const importDocument = async (event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file === undefined) return
        const content = await file.text()
        setChatOpen(true)
        await sendChat(
          `请根据下面这份文档创建一个规范项目：先提炼需求，再调用 create_project 建项目，然后写需求文档和 AGENTS.md 协议段，最后用 init_plan 拆出任务规划。文档内容：\n\n文件名：${file.name}\n\n${content.slice(0, 18000)}`,
          { project: null },
        )
      }

      return h(
        'div',
        { className: 'mpp-root' },
        h(StyleTag),
        h(
          'header',
          { className: 'mpp-header' },
          h(
            'div',
            { className: 'mpp-header-text' },
            h('h1', { className: 'mpp-title' }, '我的项目'),
            h(
              'p',
              { className: 'mpp-subtitle' },
              data === null
                ? '正在读取项目'
                : `${data.counts.total} 个项目 · ${data.counts.active} 个活跃 · ${data.counts.linked} 个已关联知识库`,
            ),
          ),
          h(
            'div',
            { className: 'mpp-header-actions' },
            h(
              'button',
              { type: 'button', className: 'mpp-btn', onClick: () => fileRef.current?.click(), title: '从需求或规划文档建项' },
              '从文档建项',
            ),
            h('button', { type: 'button', className: 'mpp-btn', onClick: () => setSettingsOpen(true), title: '设置' }, '设置'),
            h('button', { type: 'button', className: 'mpp-btn', onClick: () => load(true), disabled: loading }, loading ? '识别中…' : '重新识别'),
            h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: () => setCreating(true) }, '新建项目'),
          ),
        ),
        setup !== null && setup.needed && setupDismissed && !settingsOpen && data !== null && data.projects.length > 0
          ? h(
              'div',
              { className: 'mpp-banner mpp-banner-setup' },
              h('span', null, '项目根目录还不可用，当前只显示单独添加的项目。'),
              h('button', { type: 'button', className: 'mpp-btn', onClick: () => setSettingsOpen(true) }, '设置根目录'),
            )
          : null,
        error === null ? null : h('div', { className: 'mpp-banner mpp-banner-error' }, `${error}。`),
        notice === null ? null : h('div', { className: 'mpp-toast' }, notice),
        h(
          'div',
          {
            className: `mpp-body${chatOpen ? ' mpp-body-chat' : ''}`,
            style: { '--mpp-list-w': `${listWidth}px`, '--mpp-chat-w': `${chatWidth}px` },
          },
          h(
            'aside',
            { className: 'mpp-list' },
            h('div', { className: 'mpp-resizer mpp-resizer-right', onPointerDown: startResize('list'), title: '拖动调整宽度' }),
            h('input', {
              className: 'mpp-input mpp-search',
              value: query,
              onChange: (event) => setQuery(event.target.value),
              placeholder: '搜索名称、技术栈、标签',
              'aria-label': '搜索项目',
            }),
            h(
              'div',
              { className: 'mpp-filters' },
              [
                ['all', '全部'],
                ['active', '活跃'],
                ['paused', '搁置'],
                ['linked', '已关联'],
                ['manual', '已编辑'],
              ].map(([key, label]) =>
                h(
                  'button',
                  {
                    type: 'button',
                    key,
                    className: `mpp-filter${filter === key ? ' mpp-filter-active' : ''}`,
                    onClick: () => setFilter(key),
                  },
                  label,
                ),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'mpp-filter mpp-filter-add',
                  onClick: () => setGroupDialog({ mode: 'create', group: null }),
                  title: '新建分组',
                },
                '＋ 分组',
              ),
            ),
            loading && data === null
              ? h(Empty, { title: '正在识别项目', hint: '首次读取需要扫描文件，请稍候' })
              : visible.length === 0
                ? needsSetup
                  ? h(Empty, {
                      title: '先设置项目根目录',
                      hint: '选择一个存放项目的文件夹，插件会识别里面的项目；不在里面的项目可以单独添加。',
                      action: h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: () => setSettingsOpen(true) }, '选择项目根目录'),
                    })
                  : noProjects
                    ? h(Empty, {
                        title: '还没有项目',
                        hint: '点右上角「新建项目」，或在「设置」里换一个根目录。',
                        action: h('button', { type: 'button', className: 'mpp-btn mpp-btn-primary', onClick: () => setCreating(true) }, '新建项目'),
                      })
                    : h(Empty, { title: '没有匹配的项目', hint: '换个关键词，或点“重新识别”' })
                : h(
                    'div',
                    { className: 'mpp-rows' },
                    sections.map((section) => {
                      const showEmpty = section.projects.length === 0 && filter === 'all' && query.trim() === ''
                      if (section.projects.length === 0 && !showEmpty) return null
                      const sectionDropping = dropHint !== null && dropHint.kind === 'group' && dropHint.id === section.id
                      return h(
                        'div',
                        { className: 'mpp-section', key: section.id ?? '__none__' },
                        h(
                          'div',
                          {
                            className: `mpp-section-head${sectionDropping ? ' mpp-section-drop' : ''}`,
                            onDragOver: (event) => {
                              if (dragName === null) return
                              event.preventDefault()
                              setDropHint({ kind: 'group', id: section.id })
                            },
                            onDragLeave: () =>
                              setDropHint((current) =>
                                current !== null && current.kind === 'group' && current.id === section.id ? null : current,
                              ),
                            onDrop: (event) => {
                              event.preventDefault()
                              const name = dragName
                              setDragName(null)
                              setDropHint(null)
                              if (name !== null) reorder(name, { kind: 'group', id: section.id })
                            },
                          },
                          h('span', { className: 'mpp-section-name' }, section.name),
                          h('span', { className: 'mpp-section-count' }, section.projects.length),
                          section.id === null
                            ? null
                            : h(
                                'span',
                                { className: 'mpp-section-actions' },
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'mpp-icon-btn',
                                    onClick: () => setGroupDialog({ mode: 'rename', group: section }),
                                    title: '重命名分组',
                                  },
                                  '重命名',
                                ),
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'mpp-icon-btn',
                                    onClick: () => deleteGroup(section),
                                    title: '删除分组',
                                  },
                                  '删除',
                                ),
                              ),
                        ),
                        section.projects.map((project) =>
                          h(ProjectRow, {
                            key: project.name,
                            project,
                            active: project.name === selected,
                            onSelect: setSelected,
                            onOpen: openFolder,
                            dragging: dragName === project.name,
                            dropHint:
                              dropHint !== null && dropHint.kind === 'row' && dropHint.name === project.name
                                ? dropHint.position
                                : undefined,
                            onDragStart: (event) => {
                              event.dataTransfer.effectAllowed = 'move'
                              event.dataTransfer.setData('text/plain', project.name)
                              setDragName(project.name)
                            },
                            onDragEnd: () => {
                              setDragName(null)
                              setDropHint(null)
                            },
                            onDragOver: (event) => {
                              if (dragName === null || dragName === project.name) return
                              event.preventDefault()
                              const rect = event.currentTarget.getBoundingClientRect()
                              setDropHint({
                                kind: 'row',
                                name: project.name,
                                position: event.clientY < rect.top + rect.height / 2 ? 'before' : 'after',
                              })
                            },
                            onDragLeave: () =>
                              setDropHint((current) =>
                                current !== null && current.kind === 'row' && current.name === project.name ? null : current,
                              ),
                            onDrop: (event) => {
                              event.preventDefault()
                              const name = dragName ?? event.dataTransfer.getData('text/plain')
                              setDragName(null)
                              setDropHint(null)
                              if (name === null || name === '' || name === project.name) return
                              const rect = event.currentTarget.getBoundingClientRect()
                              const position = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                              reorder(name, { kind: 'row', name: project.name, position })
                            },
                          }),
                        ),
                        showEmpty && section.projects.length === 0
                          ? h('div', { className: 'mpp-section-empty' }, '拖项目到这里')
                          : null,
                      )
                    }),
                  ),
          ),
          h(
            'section',
            { className: 'mpp-detail' },
            current === null
              ? h(Empty, { title: '选一个项目查看详情', hint: '左侧列出项目根目录下的所有文件夹' })
              : h(
                  'div',
                  { className: `mpp-detail-wrap${tab === 'tasks' ? ' mpp-detail-wrap-wide' : ''}` },
                  h(
                    'div',
                    { className: 'mpp-tabs' },
                    [
                      ['overview', '概览'],
                      ['tasks', '任务'],
                      ['readme', 'README'],
                    ].map(([key, label]) =>
                      h(
                        'button',
                        {
                          type: 'button',
                          key,
                          className: `mpp-tab${tab === key ? ' mpp-tab-active' : ''}`,
                          onClick: () => {
                            setTab(key)
                            setEditing(false)
                          },
                        },
                        label,
                        key === 'tasks' && current.tasks !== null ? h('span', { className: 'mpp-tab-count' }, current.tasks.summary.total) : null,
                      ),
                    ),
                    h('span', { className: 'mpp-tabs-spacer' }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'mpp-btn mpp-btn-small',
                        onClick: () => setChatOpen((open) => !open),
                        title: 'AI 助手',
                      },
                      chatOpen ? '收起助手' : 'AI 助手',
                    ),
                  ),
                  tab === 'overview'
                    ? editing
                      ? h(Editor, { project: current, onCancel: () => setEditing(false), onSaved: saveAndReload })
                      : h(Detail, {
                          project: current,
                          onEdit: () => setEditing(true),
                          onOpen: () => openFolder(current.name),
                          onOpenVault: openVault,
                          onOpenNote: openNote,
                        })
                    : tab === 'tasks'
                      ? h(TasksPanel, {
                          project: current,
                          onUpdate: updateTaskStatus,
                          onGenerate: generatePlan,
                          onSync: syncPlanFiles,
                          syncing,
                        })
                      : h(ReadmeView, { project: current }),
                ),
          ),
          chatOpen
            ? h(ChatDrawer, {
                project: current,
                messages: chatMessages,
                live: chatLive,
                busy: chatBusy,
                onSend: (text) => sendChat(text),
                onStop: stopChat,
                onAnswer: answerQuestion,
                onRetry: retryLast,
                onResizeStart: startResize('chat'),
                models,
                modelChoice,
                onModelChange: setModelChoice,
                prices,
                onSavePrice: saveModelPrice,
                sessionUsage,
                onClose: () => setChatOpen(false),
                onClear: () => {
                  setChatMessages([])
                  chatLoadedFor.current = currentName
                },
              })
            : null,
        ),
        h('input', {
          ref: fileRef,
          type: 'file',
          accept: '.md,.markdown,.txt',
          style: { display: 'none' },
          onChange: importDocument,
        }),
        creating ? h(CreateDialog, { onClose: () => setCreating(false), onCreated: createAndSelect }) : null,
        groupDialog === null
          ? null
          : h(GroupDialog, {
              mode: groupDialog.mode,
              group: groupDialog.group,
              onClose: () => setGroupDialog(null),
              onSubmit: saveGroup,
            }),
        showSettings
          ? h(SettingsDialog, {
              setup: setup ?? { rootDir: '', vaultDir: '', extraProjects: [] },
              firstRun: setup !== null && setup.needed && !setupDismissed,
              onClose: () => {
                setSettingsOpen(false)
                setSetupDismissed(true)
              },
              onSaved: (overview) => {
                setData(overview)
                setSettingsOpen(false)
                setSetupDismissed(true)
                flash('目录设置已保存')
              },
            })
          : null,
      )
    }

    function Detail({ project, onEdit, onOpen, onOpenVault, onOpenNote }) {
      return h(
        'article',
        { className: 'mpp-article' },
        h(
          'div',
          { className: 'mpp-article-head' },
          h(
            'div',
            { className: 'mpp-article-title-wrap' },
            h('h2', { className: 'mpp-article-title' }, project.title),
            h(
              'div',
              { className: 'mpp-article-badges' },
              h(StatusBadge, { status: project.status }),
              project.version === null ? null : h(Chip, { tone: 'brand' }, `v${project.version}`),
              h(Chip, null, project.category),
              project.hasManual ? h(Chip, { tone: 'warn' }, '已手动编辑') : null,
            ),
          ),
          h(
            'div',
            { className: 'mpp-article-actions' },
            project.vault === null
              ? null
              : h('button', { type: 'button', className: 'mpp-btn', onClick: onOpenVault, title: '在 Obsidian 中打开这个知识库' }, 'Obsidian'),
            h(
              'button',
              { type: 'button', className: 'mpp-btn mpp-btn-folder', onClick: onOpen, title: project.path },
              h(FolderGlyph, { size: 13 }),
              '打开文件夹',
            ),
            h('button', { type: 'button', className: 'mpp-btn', onClick: onEdit }, '编辑'),
          ),
        ),
        h(
          'p',
          { className: 'mpp-summary' },
          project.summary === null ? '还没有简介。点“编辑”写一句，或补一份 README。' : project.summary,
        ),
        project.tasks === null
          ? null
          : h(
              'div',
              { className: 'mpp-card mpp-progress-card' },
              h(
                'div',
                { className: 'mpp-task-summary-head' },
                h('h3', { className: 'mpp-card-title mpp-card-title-inline' }, '开发进度'),
                h('span', { className: 'mpp-task-percent' }, `${project.tasks.summary.percent}%`),
                h('span', { className: 'mpp-muted' }, `${project.tasks.summary.done}/${project.tasks.summary.total} 完成`),
              ),
              h(ProgressBar, { percent: project.tasks.summary.percent }),
            ),
        h(
          'div',
          { className: 'mpp-card' },
          h('h3', { className: 'mpp-card-title' }, '技术栈'),
          h(StackBlock, { project }),
        ),
        h(
          'div',
          { className: 'mpp-card' },
          h('h3', { className: 'mpp-card-title' }, '语言分布'),
          h(LanguageBar, { languages: project.languages }),
        ),
        h(
          'div',
          { className: 'mpp-card' },
          h('h3', { className: 'mpp-card-title' }, '文档覆盖'),
          h(DocChecklist, { project }),
        ),
        h(
          'div',
          { className: 'mpp-card' },
          h('h3', { className: 'mpp-card-title' }, '知识库笔记'),
          h(VaultBlock, { project, onOpenNote }),
        ),
        h(
          'div',
          { className: 'mpp-card' },
          h('h3', { className: 'mpp-card-title' }, '项目信息'),
          h(Meta, { project }),
        ),
      )
    }

    /* ------------------------------------------------------------------ 样式 */

    function StyleTag() {
      return h('style', null, `
.mpp-root { position:relative; box-sizing:border-box; height:100%; min-height:0; display:flex; flex-direction:column; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:13px; overflow:hidden; }
.mpp-header { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; padding:18px 22px 14px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.mpp-title { margin:0; font-size:18px; font-weight:600; letter-spacing:.01em; }
.mpp-subtitle { margin:4px 0 0; color:var(--dsw-alias-label-secondary); font-size:12px; }
.mpp-header-actions { display:flex; gap:8px; flex:none; }
.mpp-body { flex:1; min-height:0; display:grid; grid-template-columns:var(--mpp-list-w, 300px) minmax(0,1fr); }
.mpp-list { position:relative; display:flex; flex-direction:column; min-height:0; border-right:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); }
.mpp-search { margin:12px 12px 8px; }
.mpp-filters { display:flex; flex-wrap:wrap; gap:6px; padding:0 12px 10px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.mpp-filter { border:1px solid transparent; background:transparent; color:var(--dsw-alias-label-secondary); font-size:12px; padding:3px 8px; border-radius:999px; cursor:pointer; }
.mpp-filter:hover { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.mpp-filter-active { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-border-l2); }
.mpp-filter-add { margin-left:auto; color:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-border-l1); }
.mpp-rows { overflow-y:auto; padding:8px; display:flex; flex-direction:column; gap:2px; }
.mpp-row { position:relative; text-align:left; border:1px solid transparent; background:transparent; border-radius:10px; padding:10px; cursor:grab; color:inherit; font:inherit; display:flex; flex-direction:column; gap:6px; }
.mpp-row:active { cursor:grabbing; }
.mpp-row:hover { background:var(--dsw-alias-bg-layer-2); }
.mpp-row-active { background:var(--dsw-alias-bg-layer-2); border-color:var(--dsw-alias-border-l2); }
.mpp-row-dragging { opacity:.45; }
.mpp-row-drop-before::before, .mpp-row-drop-after::after { content:''; position:absolute; left:8px; right:8px; height:2px; border-radius:2px; background:var(--dsw-alias-brand-primary); }
.mpp-row-drop-before::before { top:-3px; }
.mpp-row-drop-after::after { bottom:-3px; }
.mpp-row-head { display:flex; align-items:center; gap:6px; }
.mpp-drag-dots { color:var(--dsw-alias-label-secondary); font-size:10px; letter-spacing:-1px; opacity:.45; }
.mpp-row:hover .mpp-drag-dots { opacity:1; }
.mpp-row-title { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mpp-pin { color:var(--dsw-alias-state-warn-primary); font-size:11px; }
.mpp-version { margin-left:auto; font-size:11px; color:var(--dsw-alias-label-secondary); background:var(--dsw-alias-bg-base); border:1px solid var(--dsw-alias-border-l1); border-radius:999px; padding:0 6px; }
.mpp-row-open { display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border-radius:6px; color:var(--dsw-alias-label-secondary); cursor:pointer; opacity:0; transition:opacity .12s ease; }
.mpp-row:hover .mpp-row-open, .mpp-row-open:focus-visible { opacity:1; }
.mpp-row-open:hover { background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); }
.mpp-section { display:flex; flex-direction:column; gap:2px; margin-bottom:6px; }
.mpp-section-head { display:flex; align-items:center; gap:6px; padding:4px 6px; border-radius:6px; color:var(--dsw-alias-label-secondary); font-size:11px; letter-spacing:.04em; }
.mpp-section-head:hover { background:var(--dsw-alias-bg-layer-2); }
.mpp-section-drop { outline:1px dashed var(--dsw-alias-brand-primary); outline-offset:-1px; }
.mpp-section-name { font-weight:600; }
.mpp-section-count { opacity:.75; }
.mpp-section-actions { margin-left:auto; display:flex; gap:4px; opacity:0; transition:opacity .12s ease; }
.mpp-section-head:hover .mpp-section-actions, .mpp-section-head:focus-within .mpp-section-actions { opacity:1; }
.mpp-icon-btn { font:inherit; font-size:11px; border:none; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; padding:1px 4px; border-radius:4px; }
.mpp-icon-btn:hover { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); }
.mpp-section-empty { margin:0 8px 6px; border:1px dashed var(--dsw-alias-border-l1); border-radius:8px; padding:8px; text-align:center; font-size:11px; color:var(--dsw-alias-label-secondary); }
.mpp-row-meta { display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:11px; }
.mpp-row-stack { display:flex; gap:4px; flex-wrap:wrap; }
.mpp-muted { color:var(--dsw-alias-label-secondary); }
.mpp-detail { overflow-y:auto; min-height:0; padding:20px 24px 48px; }
.mpp-article { max-width:900px; margin:0 auto; display:flex; flex-direction:column; gap:16px; }
.mpp-article-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
.mpp-article-actions { display:flex; gap:8px; flex:none; }
.mpp-btn-folder { display:inline-flex; align-items:center; gap:5px; }
.mpp-article-title { margin:0 0 8px; font-size:20px; font-weight:600; }
.mpp-article-badges { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
.mpp-summary { margin:0; line-height:1.7; color:var(--dsw-alias-label-primary); }
.mpp-card { border:1px solid var(--dsw-alias-border-l1); border-radius:12px; padding:14px 16px; background:var(--dsw-alias-bg-layer-1); }
.mpp-card-title { margin:0 0 10px; font-size:13px; font-weight:600; color:var(--dsw-alias-label-secondary); }
.mpp-chips { display:flex; flex-wrap:wrap; gap:6px; }
.mpp-chip { display:inline-flex; align-items:center; gap:4px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-base); border-radius:999px; padding:2px 9px; font-size:12px; }
.mpp-chip-brand { border-color:var(--dsw-alias-brand-primary); color:var(--dsw-alias-brand-primary); }
.mpp-chip-warn { border-color:var(--dsw-alias-state-warn-primary); color:var(--dsw-alias-state-warn-primary); }
.mpp-chip-ver { color:var(--dsw-alias-label-secondary); font-size:11px; }
.mpp-groups { display:flex; flex-direction:column; gap:10px; }
.mpp-group { display:flex; gap:10px; align-items:flex-start; }
.mpp-group-name { flex:none; width:78px; color:var(--dsw-alias-label-secondary); font-size:12px; padding-top:3px; }
.mpp-langs { display:flex; flex-direction:column; gap:6px; }
.mpp-lang { display:grid; grid-template-columns:96px minmax(0,1fr) 44px; align-items:center; gap:10px; font-size:12px; }
.mpp-lang-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mpp-lang-track { height:6px; border-radius:3px; background:var(--dsw-alias-bg-layer-2); overflow:hidden; }
.mpp-lang-fill { display:block; height:100%; border-radius:3px; background:var(--dsw-alias-brand-primary); opacity:.8; }
.mpp-lang-num { text-align:right; color:var(--dsw-alias-label-secondary); }
.mpp-docs { display:flex; flex-wrap:wrap; gap:8px; }
.mpp-doc { display:inline-flex; align-items:center; gap:6px; font-size:12px; color:var(--dsw-alias-label-secondary); border:1px dashed var(--dsw-alias-border-l1); border-radius:8px; padding:3px 8px; }
.mpp-doc-done { color:var(--dsw-alias-state-success-primary); border-style:solid; border-color:var(--dsw-alias-border-l2); }
.mpp-vault-head { display:flex; align-items:baseline; justify-content:space-between; gap:12px; margin-bottom:10px; }
.mpp-vault-path { font-weight:600; }
.mpp-link { border:none; background:transparent; padding:0; font:inherit; color:inherit; cursor:pointer; text-align:left; }
.mpp-link:hover { color:var(--dsw-alias-brand-primary); text-decoration:underline; }
.mpp-note-link { border:none; background:transparent; padding:0; font:inherit; font-size:12px; color:var(--dsw-alias-label-secondary); cursor:pointer; text-align:left; }
.mpp-note-link:hover { color:var(--dsw-alias-brand-primary); text-decoration:underline; }
.mpp-vault-groups { display:flex; flex-direction:column; gap:10px; }
.mpp-vault-group { display:flex; gap:10px; align-items:flex-start; }
.mpp-note-list { margin:0; padding:0; list-style:none; display:flex; flex-wrap:wrap; gap:6px; }
.mpp-note-list li { font-size:12px; color:var(--dsw-alias-label-secondary); }
.mpp-meta { display:grid; grid-template-columns:96px minmax(0,1fr); gap:6px 12px; margin:0; font-size:12px; }
.mpp-meta dt { color:var(--dsw-alias-label-secondary); }
.mpp-meta dd { margin:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mpp-status { display:inline-flex; align-items:center; gap:5px; font-size:11px; }
.mpp-dot { width:6px; height:6px; border-radius:50%; background:currentColor; }
.mpp-status-ok { color:var(--dsw-alias-state-success-primary); }
.mpp-status-warn { color:var(--dsw-alias-state-warn-primary); }
.mpp-status-idle { color:var(--dsw-alias-state-idle-primary); }
.mpp-btn { font:inherit; font-size:12px; padding:5px 12px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); cursor:pointer; }
.mpp-btn:hover:not(:disabled) { background:var(--dsw-alias-bg-layer-2); }
.mpp-btn:disabled { opacity:.55; cursor:default; }
.mpp-btn-primary { background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); color:#fff; }
.mpp-btn-primary:hover:not(:disabled) { filter:brightness(1.06); }
.mpp-input { font:inherit; font-size:12px; width:100%; box-sizing:border-box; padding:6px 9px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); }
.mpp-input:focus { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:-1px; }
.mpp-textarea { resize:vertical; line-height:1.6; }
.mpp-field { display:flex; flex-direction:column; gap:4px; margin-bottom:12px; }
.mpp-field-label { font-size:12px; color:var(--dsw-alias-label-secondary); }
.mpp-field-hint { font-size:11px; color:var(--dsw-alias-label-secondary); opacity:.8; }
.mpp-check { display:flex; align-items:center; gap:6px; font-size:12px; margin:4px 0 12px; }
.mpp-editor { max-width:760px; margin:0 auto; }
.mpp-editor-grid { display:grid; grid-template-columns:1fr 1fr; gap:0 14px; }
.mpp-actions { display:flex; gap:8px; margin-top:8px; }
.mpp-error { color:var(--dsw-alias-state-error-primary); font-size:12px; margin-bottom:8px; }
.mpp-banner { margin:0 22px; margin-top:12px; padding:8px 12px; border-radius:8px; font-size:12px; }
.mpp-banner-error { color:var(--dsw-alias-state-error-primary); border:1px solid var(--dsw-alias-state-error-primary); }
.mpp-banner-setup { display:flex; align-items:center; justify-content:space-between; gap:10px; border:1px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-label-secondary); }
.mpp-toast { position:absolute; top:14px; left:50%; transform:translateX(-50%); background:var(--dsw-alias-bg-overlay); border:1px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-label-primary); border-radius:999px; padding:5px 14px; font-size:12px; box-shadow:0 6px 18px rgba(0,0,0,.16); z-index:20; }
.mpp-empty { height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; padding:32px; text-align:center; }
.mpp-empty-title { font-size:13px; }
.mpp-empty-hint { font-size:12px; color:var(--dsw-alias-label-secondary); }
.mpp-empty-action { margin-top:6px; }
.mpp-overlay { position:fixed; inset:0; background:rgba(15,18,26,.5); display:flex; align-items:center; justify-content:center; z-index:4000; padding:24px; }
.mpp-dialog { width:min(520px,100%); max-height:86vh; overflow-y:auto; background:var(--dsw-alias-bg-overlay); border:1px solid var(--dsw-alias-border-l2); border-radius:14px; padding:18px 20px; box-shadow:0 20px 48px rgba(0,0,0,.24); }
.mpp-dialog-small { width:min(380px,100%); }
.mpp-dialog-title { font-size:15px; font-weight:600; margin-bottom:14px; }
.mpp-body-chat { grid-template-columns:var(--mpp-list-w, 300px) minmax(0,1fr) var(--mpp-chat-w, 380px); }
.mpp-detail-wrap { max-width:920px; margin:0 auto; display:flex; flex-direction:column; gap:14px; }
.mpp-detail-wrap-wide { max-width:100%; }
.mpp-tabs { display:flex; align-items:center; gap:2px; border-bottom:1px solid var(--dsw-alias-border-l1); padding-bottom:0; position:sticky; top:0; background:var(--dsw-alias-bg-base); z-index:2; }
.mpp-tabs-spacer { flex:1; }
.mpp-tab { font:inherit; font-size:13px; border:none; background:transparent; color:var(--dsw-alias-label-secondary); padding:7px 10px; cursor:pointer; border-bottom:2px solid transparent; margin-bottom:-1px; display:inline-flex; align-items:center; gap:5px; }
.mpp-tab:hover { color:var(--dsw-alias-label-primary); }
.mpp-tab-active { color:var(--dsw-alias-label-primary); border-bottom-color:var(--dsw-alias-brand-primary); }
.mpp-tab-count { font-size:10px; color:var(--dsw-alias-label-secondary); background:var(--dsw-alias-bg-layer-2); border-radius:999px; padding:0 5px; }
.mpp-progress { height:8px; border-radius:4px; background:var(--dsw-alias-bg-layer-2); overflow:hidden; margin:8px 0 4px; }
.mpp-progress-fill { display:block; height:100%; background:var(--dsw-alias-brand-primary); border-radius:4px; transition:width .25s ease; }
.mpp-progress-card { display:flex; flex-direction:column; gap:2px; }
.mpp-card-title-inline { margin:0; }
.mpp-task-summary { border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); border-radius:12px; padding:12px 14px; }
.mpp-task-summary-head { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.mpp-task-summary-head .mpp-btn { margin-left:0; }
.mpp-view-toggle { display:flex; gap:2px; margin-left:auto; }
.mpp-task-percent { font-size:18px; font-weight:600; }
.mpp-task-next { font-size:12px; color:var(--dsw-alias-label-secondary); margin-top:2px; }
.mpp-task-group { display:flex; flex-direction:column; gap:8px; }
.mpp-task-group-head { font-size:12px; color:var(--dsw-alias-label-secondary); padding:2px 2px 0; }
.mpp-task { border:1px solid var(--dsw-alias-border-l1); border-radius:10px; padding:10px 12px; background:var(--dsw-alias-bg-layer-1); display:flex; flex-direction:column; gap:6px; }
.mpp-task-done { opacity:.75; }
.mpp-task-head { display:flex; align-items:center; gap:8px; }
.mpp-task-id { font-size:11px; color:var(--dsw-alias-label-secondary); font-variant-numeric:tabular-nums; }
.mpp-task-title { font-weight:600; }
.mpp-task-status { margin-left:auto; font-size:11px; border-radius:999px; padding:1px 7px; border:1px solid var(--dsw-alias-border-l1); }
.mpp-task-status-doing { color:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); }
.mpp-task-status-blocked { color:var(--dsw-alias-state-error-primary); border-color:var(--dsw-alias-state-error-primary); }
.mpp-task-status-done { color:var(--dsw-alias-state-success-primary); border-color:var(--dsw-alias-state-success-primary); }
.mpp-task-desc { margin:0; font-size:12px; color:var(--dsw-alias-label-secondary); line-height:1.6; }
.mpp-task-deps { font-size:11px; color:var(--dsw-alias-label-secondary); display:flex; flex-wrap:wrap; gap:5px; align-items:center; }
.mpp-dep { border:1px solid var(--dsw-alias-border-l1); border-radius:6px; padding:0 5px; }
.mpp-dep-done { color:var(--dsw-alias-state-success-primary); border-color:var(--dsw-alias-state-success-primary); }
.mpp-task-accept { margin:0; padding-left:18px; font-size:12px; color:var(--dsw-alias-label-secondary); line-height:1.6; }
.mpp-task-note { font-size:11px; color:var(--dsw-alias-label-secondary); border-left:2px solid var(--dsw-alias-border-l2); padding-left:8px; }
.mpp-task-actions { display:flex; gap:6px; }
.mpp-btn-small { font-size:11px; padding:3px 9px; }
.mpp-tab-empty { display:flex; flex-direction:column; align-items:flex-start; gap:8px; padding:36px 20px; border:1px dashed var(--dsw-alias-border-l1); border-radius:12px; }
.mpp-tab-empty .mpp-empty-hint { margin:0; max-width:520px; }
.mpp-chat { position:relative; display:flex; flex-direction:column; min-height:0; border-left:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); }
.mpp-resizer { position:absolute; top:0; bottom:0; width:6px; cursor:col-resize; z-index:8; }
.mpp-resizer-right { right:-3px; }
.mpp-resizer-left { left:-3px; }
.mpp-resizer:hover, .mpp-resizer:active { background:var(--dsw-alias-brand-primary); opacity:.35; }
.mpp-chat-head { display:flex; align-items:center; gap:8px; padding:10px 12px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.mpp-chat-title { display:flex; flex-direction:column; gap:1px; font-size:13px; font-weight:600; }
.mpp-chat-title .mpp-muted { font-size:11px; font-weight:400; }
.mpp-chat-head-actions { margin-left:auto; display:flex; gap:2px; }
.mpp-chat-log { flex:1; min-height:0; overflow-y:auto; padding:12px; display:flex; flex-direction:column; gap:8px; }
.mpp-chat-hint { font-size:12px; color:var(--dsw-alias-label-secondary); line-height:1.7; }
.mpp-chat-msg { display:flex; }
.mpp-chat-user { justify-content:flex-end; }
.mpp-chat-bubble { max-width:92%; font-size:12px; line-height:1.7; padding:7px 10px; border-radius:10px; white-space:pre-wrap; word-break:break-word; }
.mpp-chat-user .mpp-chat-bubble { background:var(--dsw-alias-brand-primary); color:#fff; }
.mpp-chat-assistant .mpp-chat-bubble { background:var(--dsw-alias-bg-base); border:1px solid var(--dsw-alias-border-l1); }
.mpp-chat-activity { font-size:11px; color:var(--dsw-alias-label-secondary); display:flex; align-items:center; gap:6px; }
.mpp-chat-activity-bad { color:var(--dsw-alias-state-error-primary); }
.mpp-chat-error { font-size:11px; color:var(--dsw-alias-state-error-primary); }
.mpp-chat-input { display:flex; flex-direction:column; gap:6px; padding:10px 12px; border-top:1px solid var(--dsw-alias-border-l1); }
.mpp-chat-model { display:flex; align-items:center; gap:6px; padding:8px 12px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.mpp-model-select { flex:1; min-width:0; font-size:11.5px; padding:4px 6px; }
.mpp-chat-usage { display:flex; justify-content:space-between; gap:8px; padding:6px 12px; font-size:10.5px; color:var(--dsw-alias-label-secondary); border-top:1px solid var(--dsw-alias-border-l1); }
.mpp-chat-cost { color:var(--dsw-alias-state-success-primary); font-variant-numeric:tabular-nums; }
.mpp-chat-price { display:flex; align-items:center; gap:6px; padding:6px 12px; border-top:1px solid var(--dsw-alias-border-l1); flex-wrap:wrap; }
.mpp-chat-price .mpp-input { width:82px; }
.mpp-chat-price .mpp-field-hint { width:100%; }
.mpp-chat-input .mpp-btn { align-self:flex-end; }
.mpp-chat-input-actions { display:flex; justify-content:flex-end; gap:6px; }
.mpp-chat-plain { white-space:pre-wrap; word-break:break-word; font-size:12px; line-height:1.75; }
.mpp-asks { display:flex; flex-direction:column; gap:8px; margin:6px 0; }
.mpp-question { border:1px solid var(--dsw-alias-brand-primary); border-radius:10px; padding:10px; background:var(--dsw-alias-bg-base); display:flex; flex-direction:column; gap:8px; }
.mpp-question-saved { border-color:var(--dsw-alias-border-l1); }
.mpp-question-title { font-size:11px; font-weight:600; color:var(--dsw-alias-brand-primary); }
.mpp-q { display:flex; flex-direction:column; gap:4px; }
.mpp-q-header { font-size:10.5px; letter-spacing:.04em; color:var(--dsw-alias-label-secondary); }
.mpp-q-text { font-size:12px; line-height:1.6; }
.mpp-q-options { display:flex; flex-direction:column; gap:4px; }
.mpp-q-option { display:flex; flex-direction:column; gap:1px; text-align:left; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); border-radius:8px; padding:5px 8px; cursor:pointer; font:inherit; font-size:11.5px; color:inherit; }
.mpp-q-option:hover:not(:disabled) { border-color:var(--dsw-alias-border-l2); }
.mpp-q-option-active { border-color:var(--dsw-alias-brand-primary); background:var(--dsw-alias-bg-layer-2); }
.mpp-q-option-label { font-weight:600; }
.mpp-q-option-desc { font-size:10.5px; color:var(--dsw-alias-label-secondary); }
.mpp-q-custom { font-size:11.5px; }
.mpp-q-answered { font-size:11.5px; color:var(--dsw-alias-state-success-primary); }
.mpp-question-actions { display:flex; align-items:center; gap:8px; justify-content:flex-end; }
.mpp-question-actions .mpp-error { flex:1; margin:0; }
.mpp-question-done { padding:7px 10px; gap:2px; }
.mpp-question-done summary { cursor:pointer; font-size:11.5px; color:var(--dsw-alias-label-secondary); }
.mpp-q-summary { font-size:11.5px; line-height:1.55; padding-top:4px; margin-top:4px; border-top:1px dashed var(--dsw-alias-border-l1); }
.mpp-chat-jump { position:absolute; right:14px; bottom:150px; z-index:9; font:inherit; font-size:11px; padding:4px 10px; border-radius:999px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-overlay); color:var(--dsw-alias-label-primary); cursor:pointer; box-shadow:0 4px 12px rgba(0,0,0,.18); }
.mpp-failure { margin-top:6px; border:1px solid var(--dsw-alias-state-error-primary); border-radius:8px; padding:8px 10px; display:flex; flex-direction:column; gap:4px; align-items:flex-start; }
.mpp-failure-title { font-size:12px; font-weight:600; color:var(--dsw-alias-state-error-primary); }
.mpp-failure-reason { font-size:11.5px; }
.mpp-failure-writes { font-size:11px; color:var(--dsw-alias-label-secondary); }
.mpp-chat-md { font-size:12.5px; line-height:1.75; overflow-wrap:break-word; }
.mpp-chat-md > *:first-child { margin-top:0; }
.mpp-chat-md > *:last-child { margin-bottom:0; }
.mpp-chat-md p { margin:6px 0; }
.mpp-chat-md h1, .mpp-chat-md h2, .mpp-chat-md h3 { margin:12px 0 6px; font-size:13.5px; }
.mpp-chat-md ul, .mpp-chat-md ol { margin:6px 0; padding-left:20px; }
.mpp-chat-md code { background:var(--dsw-alias-bg-layer-2); border-radius:4px; padding:0 4px; font-size:11.5px; }
.mpp-chat-md pre { background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); border-radius:6px; padding:8px 10px; overflow-x:auto; }
.mpp-chat-md pre code { background:transparent; padding:0; }
.mpp-chat-md table { border-collapse:collapse; margin:8px 0; }
.mpp-chat-md th, .mpp-chat-md td { border:1px solid var(--dsw-alias-border-l1); padding:3px 7px; font-size:11.5px; }
.mpp-think { margin-bottom:6px; border-left:2px solid var(--dsw-alias-border-l2); padding-left:8px; }
.mpp-think summary { cursor:pointer; font-size:11px; color:var(--dsw-alias-label-secondary); }
.mpp-think-body { margin-top:4px; font-size:11.5px; line-height:1.7; color:var(--dsw-alias-label-secondary); white-space:pre-wrap; max-height:220px; overflow-y:auto; }
.mpp-tools { display:flex; flex-direction:column; gap:4px; margin:4px 0 8px; }
.mpp-tool { border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-base); overflow:hidden; }
.mpp-tool-head { display:flex; align-items:center; gap:6px; width:100%; border:none; background:transparent; color:inherit; font:inherit; font-size:11.5px; padding:5px 8px; cursor:pointer; text-align:left; }
.mpp-tool-head:hover { background:var(--dsw-alias-bg-layer-2); }
.mpp-tool-dot { width:6px; height:6px; border-radius:50%; background:var(--dsw-alias-state-success-primary); flex:none; }
.mpp-tool-running .mpp-tool-dot, .mpp-tool-running .mpp-tool-state { color:var(--dsw-alias-brand-primary); }
.mpp-tool-bad .mpp-tool-dot { background:var(--dsw-alias-state-error-primary); }
.mpp-tool-bad .mpp-tool-state { color:var(--dsw-alias-state-error-primary); }
.mpp-tool-name { font-weight:600; flex:none; }
.mpp-tool-summary { color:var(--dsw-alias-label-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; min-width:0; }
.mpp-tool-state { flex:none; font-size:10.5px; color:var(--dsw-alias-label-secondary); }
.mpp-tool-body { margin:0; border-top:1px solid var(--dsw-alias-border-l1); padding:6px 8px; font-size:11px; line-height:1.6; white-space:pre-wrap; max-height:180px; overflow:auto; color:var(--dsw-alias-label-secondary); }
.mpp-vault-picks { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:-6px 0 12px; }
.mpp-chip-plain { cursor:pointer; color:var(--dsw-alias-label-secondary); }
.mpp-chip-plain:hover { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-border-l2); }
.mpp-spinner { width:10px; height:10px; border:2px solid var(--dsw-alias-border-l2); border-top-color:var(--dsw-alias-brand-primary); border-radius:50%; display:inline-block; animation:mpp-spin 0.8s linear infinite; }
@keyframes mpp-spin { to { transform:rotate(360deg); } }
.mpp-readme-wrap { border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-layer-1); padding:16px 22px 26px; }
.mpp-readme-path { font-size:11px; color:var(--dsw-alias-label-secondary); margin-bottom:8px; font-family:ui-monospace,Consolas,monospace; }
.mpp-readme { font-size:13.5px; line-height:1.75; color:var(--dsw-alias-label-primary); overflow-wrap:break-word; }
.mpp-readme > *:first-child { margin-top:0; }
.mpp-readme h1, .mpp-readme h2, .mpp-readme h3, .mpp-readme h4 { margin:22px 0 10px; line-height:1.35; font-weight:600; }
.mpp-readme h1 { font-size:22px; padding-bottom:7px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.mpp-readme h2 { font-size:18px; padding-bottom:6px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.mpp-readme h3 { font-size:15px; }
.mpp-readme h4 { font-size:13.5px; }
.mpp-readme p { margin:10px 0; }
.mpp-readme ul, .mpp-readme ol { margin:10px 0; padding-left:24px; }
.mpp-readme li + li { margin-top:4px; }
.mpp-readme a { color:var(--dsw-alias-brand-primary); text-decoration:none; }
.mpp-readme a:hover { text-decoration:underline; }
.mpp-readme img { max-width:100%; height:auto; border-radius:6px; }
.mpp-readme code { font-family:ui-monospace,Consolas,monospace; font-size:12px; background:var(--dsw-alias-bg-layer-2); border-radius:4px; padding:1px 5px; }
.mpp-readme pre { background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); border-radius:8px; padding:12px 14px; overflow-x:auto; }
.mpp-readme pre code { background:transparent; padding:0; font-size:12px; line-height:1.6; }
.mpp-readme blockquote { margin:12px 0; padding:2px 14px; border-left:3px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-label-secondary); }
.mpp-readme table { border-collapse:collapse; margin:12px 0; display:block; overflow-x:auto; }
.mpp-readme th, .mpp-readme td { border:1px solid var(--dsw-alias-border-l1); padding:6px 10px; font-size:12px; }
.mpp-readme th { background:var(--dsw-alias-bg-layer-2); font-weight:600; }
.mpp-readme hr { border:none; border-top:1px solid var(--dsw-alias-border-l1); margin:18px 0; }
.mpp-readme input[type="checkbox"] { margin-right:6px; }
.mpp-readme-state { padding:28px; text-align:center; font-size:12px; color:var(--dsw-alias-label-secondary); }
.mpp-board-area { display:flex; flex-direction:column; gap:10px; min-height:0; }
.mpp-board-scroll { overflow:auto; border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-layer-1); padding:14px; height:clamp(320px, calc(100vh - 380px), 760px); }
.mpp-board-content { position:relative; display:flex; gap:44px; align-items:flex-start; width:max-content; min-width:100%; min-height:100%; }
.mpp-board-edges { position:absolute; left:0; top:0; pointer-events:none; overflow:visible; }
.mpp-board-edge { fill:none; stroke:var(--dsw-alias-border-l2); stroke-width:1.6; }
.mpp-board-col { display:flex; flex-direction:column; gap:8px; width:232px; flex:none; position:relative; z-index:1; }
.mpp-board-col-head { display:flex; align-items:center; justify-content:space-between; font-size:11px; color:var(--dsw-alias-label-secondary); padding:0 2px 2px; }
.mpp-board-col-count { font-size:10px; background:var(--dsw-alias-bg-layer-2); border-radius:999px; padding:0 6px; }
.mpp-board-stack { display:flex; flex-direction:column; gap:12px; }
.mpp-node { text-align:left; border:1px solid var(--dsw-alias-border-l1); border-left-width:3px; border-radius:10px; background:var(--dsw-alias-bg-base); padding:9px 10px; cursor:pointer; font:inherit; color:inherit; display:flex; flex-direction:column; gap:4px; position:relative; }
.mpp-node:hover { border-color:var(--dsw-alias-border-l2); }
.mpp-node-selected { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:1px; }
.mpp-node-todo { border-left-color:var(--dsw-alias-border-l2); }
.mpp-node-doing { border-left-color:var(--dsw-alias-brand-primary); }
.mpp-node-blocked { border-left-color:var(--dsw-alias-state-error-primary); }
.mpp-node-done { border-left-color:var(--dsw-alias-state-success-primary); opacity:.86; }
.mpp-node-head { display:flex; align-items:center; justify-content:space-between; gap:6px; }
.mpp-node-id { font-size:10.5px; font-family:ui-monospace,Consolas,monospace; color:var(--dsw-alias-label-secondary); }
.mpp-node-status { font-size:10px; border-radius:999px; padding:0 6px; border:1px solid currentColor; }
.mpp-node-status-todo { color:var(--dsw-alias-label-secondary); }
.mpp-node-status-doing { color:var(--dsw-alias-brand-primary); }
.mpp-node-status-blocked { color:var(--dsw-alias-state-error-primary); }
.mpp-node-status-done { color:var(--dsw-alias-state-success-primary); }
.mpp-node-title { font-size:12px; font-weight:600; line-height:1.5; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.mpp-node-meta { font-size:10.5px; color:var(--dsw-alias-label-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mpp-board-detail { border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-layer-1); padding:12px 14px; display:flex; flex-direction:column; gap:6px; max-height:260px; overflow:auto; flex:none; }
.mpp-board-detail-empty { align-items:center; justify-content:center; color:var(--dsw-alias-label-secondary); font-size:12px; min-height:84px; }
.mpp-board-detail-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.mpp-board-detail-title { font-weight:600; font-size:13px; }
.mpp-board-detail-actions { margin-left:auto; display:flex; gap:6px; }
.mpp-board-detail-desc { font-size:12px; line-height:1.6; color:var(--dsw-alias-label-secondary); }
.mpp-board-detail-meta { font-size:11px; color:var(--dsw-alias-label-secondary); }
.mpp-dialog-settings { width:min(620px,100%); }
.mpp-dialog-hint { margin:0 0 12px; font-size:12px; line-height:1.7; color:var(--dsw-alias-label-secondary); }
.mpp-path-row { display:flex; gap:6px; align-items:center; }
.mpp-path-row .mpp-input { flex:1; min-width:0; }
.mpp-settings-block { margin:6px 0 12px; display:flex; flex-direction:column; gap:6px; }
.mpp-settings-block-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.mpp-agent-rows { display:flex; flex-direction:column; gap:6px; }
.mpp-agent-row { display:flex; align-items:center; justify-content:space-between; gap:10px; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; padding:6px 10px; }
.mpp-agent-info { min-width:0; display:flex; flex-direction:column; gap:2px; }
.mpp-agent-name { font-size:12px; font-weight:600; }
.mpp-agent-row .mpp-field-hint { overflow-wrap:anywhere; }
.mpp-settings-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.mpp-settings-row { display:flex; align-items:center; gap:8px; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; padding:4px 8px; font-size:12px; }
.mpp-settings-path { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-family:ui-monospace,Consolas,monospace; }
.mpp-overlay-top { z-index:4100; }
.mpp-dialog-browse { width:min(640px,100%); display:flex; flex-direction:column; gap:8px; }
.mpp-browse-crumbs { display:flex; flex-wrap:wrap; gap:2px; font-size:11px; }
.mpp-browse-roots { display:flex; flex-wrap:wrap; gap:6px; }
.mpp-browse-goto { display:flex; gap:6px; }
.mpp-browse-goto .mpp-input { flex:1; min-width:0; }
.mpp-crumb { border:none; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; padding:1px 4px; border-radius:4px; font:inherit; font-size:11px; }
.mpp-crumb:hover { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.mpp-crumb + .mpp-crumb::before { content:'/'; color:var(--dsw-alias-label-secondary); margin-right:4px; }
.mpp-browse-current { font-size:11px; color:var(--dsw-alias-label-secondary); font-family:ui-monospace,Consolas,monospace; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mpp-browse-list { min-height:160px; max-height:46vh; overflow-y:auto; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; padding:4px; }
.mpp-browse-row { display:flex; align-items:center; gap:7px; width:100%; border:none; background:transparent; color:inherit; font:inherit; font-size:12px; padding:5px 8px; border-radius:6px; cursor:pointer; text-align:left; }
.mpp-browse-row:hover { background:var(--dsw-alias-bg-layer-2); }
.mpp-browse-hidden { opacity:.45; }
.mpp-browse-icon { font-size:12px; }
.mpp-browse-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mpp-browse-new { display:flex; gap:6px; }
@media (max-width: 1200px) {
  .mpp-body-chat { grid-template-columns:var(--mpp-list-w, 300px) minmax(0,1fr); }
  .mpp-body-chat .mpp-chat { position:absolute; right:0; top:0; bottom:0; width:min(var(--mpp-chat-w, 380px),100%); z-index:30; box-shadow:-8px 0 24px rgba(0,0,0,.18); }
  .mpp-body-chat .mpp-chat .mpp-resizer { display:none; }
}
@media (max-width: 860px) {
  .mpp-body, .mpp-body-chat { grid-template-columns:1fr; }
  .mpp-resizer { display:none; }
  .mpp-list { border-right:none; border-bottom:1px solid var(--dsw-alias-border-l1); max-height:42vh; }
  .mpp-editor-grid { grid-template-columns:1fr; }
}
`)
    }

    /* -------------------------------------------------------------- 侧栏图标 */

    function PanelIcon({ size, active }) {
      const edge = typeof size === 'number' && size > 0 ? size : 16
      return h(
        'svg',
        {
          width: edge,
          height: edge,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
          style: { display: 'block' },
        },
        h('path', {
          d: 'M2 4.4C2 3.6 2.6 3 3.4 3h3l1.4 1.5h4.8c.8 0 1.4.6 1.4 1.4v6.7c0 .8-.6 1.4-1.4 1.4H3.4c-.8 0-1.4-.6-1.4-1.4V4.4Z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
          fill: active === true ? 'currentColor' : 'none',
          fillOpacity: active === true ? 0.14 : 0,
        }),
        h('path', {
          d: 'M5 8.4h6M5 10.9h4',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: 'my-projects', order: 30, label: '我的项目' }, PanelIcon),
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: 'my-projects' }, ProjectsPanel),
        )
      },
    }
  },
})
