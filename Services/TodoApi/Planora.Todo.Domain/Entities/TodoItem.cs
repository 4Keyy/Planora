using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.Todo.Domain.Enums;
using Planora.Todo.Domain.Events;

namespace Planora.Todo.Domain.Entities
{
    public class TodoItem : BaseEntity, IAggregateRoot
    {
        public const int MaxSharedUsers = 12;

        private readonly List<TodoItemTag> _tags = new();
        private readonly List<TodoItemShare> _sharedWith = new();
        private readonly List<TodoItemWorker> _workers = new();

        public string Title { get; private set; } = string.Empty;
        public string? Description { get; private set; }
        public TodoStatus Status { get; private set; } = TodoStatus.Todo;
        public Guid UserId { get; private set; }
        /// <summary>
        /// Who actually created this item. For a top-level task this equals <see cref="UserId"/>
        /// (left null — the owner is the creator). For a SUBTASK it records the collaborator who
        /// added it, which may differ from the parent owner (<see cref="UserId"/>): a subtask is
        /// owned by the parent owner for access purposes, but its creator may also rename/delete it.
        /// </summary>
        public Guid? CreatedByUserId { get; private set; }
        public Guid? CategoryId { get; private set; }
        /// <summary>
        /// The task's estimated-completion date. When <see cref="DueDateStart"/> is null this is a
        /// single target date; when it is set, this is the END (later bound) of a planned interval.
        /// Always the later of the two bounds for a range — see <see cref="SetDueRange"/>.
        /// </summary>
        public DateTime? DueDate { get; private set; }
        /// <summary>
        /// Optional START (earlier bound) of the estimated-completion interval. Null when the task
        /// has no date or only a single target date. When set, it is always ≤ <see cref="DueDate"/>
        /// and <see cref="DueDate"/> is guaranteed non-null (invariant enforced by <see cref="SetDueRange"/>).
        /// </summary>
        public DateTime? DueDateStart { get; private set; }
        public DateTime? ExpectedDate { get; private set; }
        public DateTime? ActualDate { get; private set; }
        public TodoPriority Priority { get; private set; } = TodoPriority.Medium;
        public bool IsPublic { get; private set; } = false;
        /// <summary>UTC instant the All friends audience was frozen. Null on private and legacy public rows.</summary>
        public DateTime? AllFriendsSnapshotAt { get; private set; }
        public bool Hidden { get; private set; } = false;
        public bool IsCompleted => Status == TodoStatus.Done;
        public DateTime? CompletedAt { get; private set; }
        public int? RequiredWorkers { get; private set; }

        /// <summary>
        /// When set, this item is a subtask: a child node in the parent task's tree. Subtasks
        /// are part of their parent, inherit its category/visibility/sharing, never carry a
        /// due/expected date, and are hidden from every task list (they live only in the branch).
        /// </summary>
        public Guid? ParentTodoId { get; private set; }
        public bool IsSubtask => ParentTodoId.HasValue;
        public IReadOnlyCollection<TodoItemTag> Tags => _tags.AsReadOnly();
        public IReadOnlyCollection<TodoItemShare> SharedWith => _sharedWith.AsReadOnly();
        public IReadOnlyCollection<TodoItemWorker> Workers => _workers.AsReadOnly();

        public bool IsCapacityFull =>
            RequiredWorkers.HasValue &&
            _workers.Count >= RequiredWorkers.Value - 1;

        private TodoItem() { }

        public static TodoItem Create(
            Guid userId,
            string title,
            string? description = null,
            Guid? categoryId = null,
            DateTime? dueDate = null,
            DateTime? expectedDate = null,
            TodoPriority priority = TodoPriority.Medium,
            bool isPublic = false,
            IEnumerable<Guid>? sharedWithUserIds = null,
            int? requiredWorkers = null,
            DateTime? dueDateStart = null,
            DateTime? allFriendsSnapshotAt = null)
        {
            if (string.IsNullOrWhiteSpace(title))
                throw new InvalidValueObjectException(nameof(TodoItem), "Title cannot be empty");

            ValidatePriority(priority);

            // Estimated-completion interval invariants (mirror SetDueRange): a start requires an
            // end, and the start can never be after the end. A bare end is a single target date.
            if (dueDateStart.HasValue && !dueDate.HasValue)
                throw new InvalidValueObjectException(nameof(TodoItem), "A due-date range must have an end date");
            if (dueDateStart.HasValue && dueDate!.Value < dueDateStart.Value)
                throw new InvalidValueObjectException(nameof(TodoItem), "Due-date range start cannot be after its end");

            // Removed: Allow past dates for historical todos
            // if (dueDate.HasValue && dueDate.Value < DateTime.UtcNow)
            //     throw new InvalidValueObjectException(nameof(TodoItem), "Due date cannot be in the past");

            // Removed: Allow past expected dates
            // if (expectedDate.HasValue && expectedDate.Value < DateTime.UtcNow)
            //     throw new InvalidValueObjectException(nameof(TodoItem), "Expected date cannot be in the past");

            if (allFriendsSnapshotAt.HasValue && (!isPublic || allFriendsSnapshotAt.Value.Kind != DateTimeKind.Utc))
                throw new InvalidValueObjectException(nameof(TodoItem), "An All friends snapshot requires a public task and a UTC timestamp");

            var todoItem = new TodoItem
            {
                UserId = userId,
                Title = title.Trim(),
                Description = description?.Trim(),
                CategoryId = categoryId,
                DueDate = dueDate,
                DueDateStart = dueDateStart,
                ExpectedDate = expectedDate,
                Priority = priority,
                IsPublic = isPublic,
                AllFriendsSnapshotAt = allFriendsSnapshotAt
            };
            if (sharedWithUserIds != null)
            {
                todoItem.SetSharedWith(sharedWithUserIds, userId);
            }
            if (requiredWorkers.HasValue)
            {
                todoItem.SetRequiredWorkers(requiredWorkers, userId);
            }
            todoItem.MarkAsModified(userId);

            todoItem.AddDomainEvent(new TodoItemCreatedDomainEvent(
                todoItem.Id,
                userId,
                title,
                categoryId));

            return todoItem;
        }

        /// <summary>
        /// Create a subtask attached to <paramref name="parent"/>. A subtask is a part of the
        /// parent task: it inherits the parent's category, public flag and shared audience, has
        /// its own priority/status/title, and never has a due or expected date. Nesting is not
        /// allowed — a subtask cannot itself have subtasks.
        /// </summary>
        public static TodoItem CreateSubtask(
            TodoItem parent,
            Guid creatorUserId,
            string title,
            string? description,
            TodoPriority priority = TodoPriority.Medium)
        {
            ArgumentNullException.ThrowIfNull(parent);

            if (parent.IsSubtask)
                throw new BusinessRuleViolationException("A subtask cannot be nested under another subtask");

            if (string.IsNullOrWhiteSpace(title))
                throw new InvalidValueObjectException(nameof(TodoItem), "Title cannot be empty");

            ValidatePriority(priority);

            // A subtask always belongs to the PARENT TASK'S OWNER, regardless of which collaborator
            // added it: it is "part of" the parent task, inherits the parent's category/visibility/
            // shares, and stays owner-managed (rename/delete). WHO may add a subtask (the owner, or
            // a friend with access to a shared/public parent) is authorised by the application
            // handler — completion and "in work" are already per-user for collaborators.
            var ownerId = parent.UserId;
            var subtask = new TodoItem
            {
                UserId = ownerId,
                // Record who actually added it — may be a collaborator, not the owner. This lets the
                // creator rename/delete their own subtask while access stays anchored on the owner.
                CreatedByUserId = creatorUserId,
                Title = title.Trim(),
                Description = description?.Trim(),
                // Inherited from the parent — never set independently.
                CategoryId = parent.CategoryId,
                IsPublic = parent.IsPublic,
                AllFriendsSnapshotAt = parent.AllFriendsSnapshotAt,
                ParentTodoId = parent.Id,
                // Subtasks carry their own priority but never a due/expected date.
                Priority = priority,
            };

            // Inherit the parent's shared audience so branch access matches the parent exactly.
            subtask.SetSharedWith(parent._sharedWith.Select(s => s.SharedWithUserId), ownerId);
            subtask.BindFriendshipEpochs(parent._sharedWith.ToDictionary(s => s.SharedWithUserId, s => s.FriendshipEpoch));
            subtask.MarkAsModified(ownerId);
            // Touch the tracked parent in the same transaction as the child/outbox insert.
            // Its xmin check rejects a concurrently frozen or edited inherited audience.
            var previousUpdatedAt = parent.UpdatedAt;
            parent.MarkAsModified(creatorUserId);
            // A repeated/backward clock tick must still dirty the tracked parent. PostgreSQL
            // stores microseconds, so advance by one microsecond to preserve the xmin check.
            if (previousUpdatedAt.HasValue && parent.UpdatedAt!.Value <= previousUpdatedAt.Value)
                parent.UpdatedAt = previousUpdatedAt.Value.AddTicks(10);

            // The domain event records the actual creator (which may be a collaborator, not the owner).
            subtask.AddDomainEvent(new TodoItemCreatedDomainEvent(
                subtask.Id,
                creatorUserId,
                title,
                parent.CategoryId));

            return subtask;
        }

        /// <summary>
        /// Re-anchor this subtask's inherited fields (category, public flag, shared audience) to
        /// the parent's current values. Called when the parent task changes so the invariant
        /// "a subtask is always as visible as its parent" holds.
        /// </summary>
        public void SyncInheritedFromParent(TodoItem parent, Guid userId)
        {
            ArgumentNullException.ThrowIfNull(parent);
            if (!IsSubtask || ParentTodoId != parent.Id)
                throw new BusinessRuleViolationException("Item is not a subtask of the given parent");

            CategoryId = parent.CategoryId;
            IsPublic = parent.IsPublic;
            AllFriendsSnapshotAt = parent.AllFriendsSnapshotAt;
            // SetSharedWith also evicts workers who lost access — keeps capacity consistent.
            SetSharedWith(parent._sharedWith.Select(s => s.SharedWithUserId), userId);
            BindFriendshipEpochs(parent._sharedWith.ToDictionary(s => s.SharedWithUserId, s => s.FriendshipEpoch));
            MarkAsModified(userId);
        }

        public void UpdateTitle(string title, Guid userId)
        {
            if (string.IsNullOrWhiteSpace(title))
                throw new InvalidValueObjectException(nameof(TodoItem), "Title cannot be empty");

            Title = title.Trim();
            MarkAsModified(userId);

            AddDomainEvent(new TodoItemUpdatedDomainEvent(Id, userId, title));
        }

        public void UpdateDescription(string? description, Guid userId)
        {
            Description = description?.Trim();
            MarkAsModified(userId);
        }

        public void UpdateCategory(Guid? categoryId, Guid userId)
        {
            CategoryId = categoryId;
            MarkAsModified(userId);

            AddDomainEvent(new TodoItemCategoryChangedDomainEvent(Id, userId, categoryId));
        }

        public void UpdatePriority(TodoPriority priority, Guid userId)
        {
            ValidatePriority(priority);
            Priority = priority;
            MarkAsModified(userId);
        }

        private static void ValidatePriority(TodoPriority priority)
        {
            if (!Enum.IsDefined(priority))
                throw new InvalidValueObjectException(nameof(TodoItem), "Priority must be between 1 and 5");
        }

        public void UpdateExpectedDate(DateTime? expectedDate, Guid userId)
        {
            if (expectedDate.HasValue && expectedDate.Value < DateTime.UtcNow)
                throw new InvalidValueObjectException(nameof(TodoItem), "Expected date cannot be in the past");

            ExpectedDate = expectedDate;
            MarkAsModified(userId);
        }

        public void UpdateActualDate(DateTime? actualDate, Guid userId)
        {
            ActualDate = actualDate;
            MarkAsModified(userId);

            // Auto-complete if actual date is set and status is not done
            if (actualDate.HasValue && Status != TodoStatus.Done)
            {
                MarkAsDone(userId);
            }
        }

        public void SetPublic(bool isPublic, Guid userId)
        {
            IsPublic = isPublic;
            if (!isPublic)
            {
                AllFriendsSnapshotAt = null;
                CleanupWorkersOnAccessChange(_sharedWith.Select(s => s.SharedWithUserId));
            }
            MarkAsModified(userId);
        }

        /// <summary>Materialises a server-resolved audience and evicts workers outside that circle.</summary>
        public void FreezeAllFriendsAudience(IEnumerable<Guid> audience, DateTime snapshotAt, Guid? modifiedBy = null)
        {
            ArgumentNullException.ThrowIfNull(audience);
            if (snapshotAt.Kind != DateTimeKind.Utc)
                throw new InvalidValueObjectException(nameof(TodoItem), "An All friends snapshot timestamp must be UTC");

            var ids = audience.ToArray();
            IsPublic = true;
            AllFriendsSnapshotAt = snapshotAt;
            SetSharedWith(ids, modifiedBy ?? UserId);
            SetRequiredWorkers(null, modifiedBy ?? UserId);
        }

        public void SetHidden(bool hidden, Guid userId)
        {
            Hidden = hidden;
            MarkAsModified(userId);
        }

        public bool IsOnTime()
        {
            if (!ExpectedDate.HasValue || !ActualDate.HasValue)
                return false;

            return ActualDate.Value <= ExpectedDate.Value;
        }

        public TimeSpan? GetDelay()
        {
            if (!ExpectedDate.HasValue || !ActualDate.HasValue)
                return null;

            if (ActualDate.Value > ExpectedDate.Value)
                return ActualDate.Value - ExpectedDate.Value;

            return null;
        }

        public void UpdateDueDate(DateTime? dueDate, Guid userId)
        {
            // A single target date (or a clear) — collapses any existing interval to one bound.
            SetDueRange(null, dueDate, userId);
        }

        /// <summary>
        /// Sets the estimated-completion interval. Pass <c>(null, end)</c> for a single target date,
        /// <c>(start, end)</c> for an interval, or <c>(null, null)</c> to clear it entirely. Enforces
        /// the invariants that a start always has an end and is never later than that end — the caller
        /// (UI two-click selection) is expected to pre-sort, but the domain guarantees them regardless.
        /// </summary>
        public void SetDueRange(DateTime? start, DateTime? end, Guid userId)
        {
            if (start.HasValue && !end.HasValue)
                throw new InvalidValueObjectException(nameof(TodoItem), "A due-date range must have an end date");
            if (start.HasValue && end!.Value < start.Value)
                throw new InvalidValueObjectException(nameof(TodoItem), "Due-date range start cannot be after its end");

            DueDateStart = start;
            DueDate = end;
            MarkAsModified(userId);
        }

        public void MarkAsDone(Guid userId)
        {
            if (IsCompleted)
                throw new BusinessRuleViolationException("Todo is already completed");

            Status = TodoStatus.Done;
            CompletedAt = DateTime.UtcNow;

            // Set actual date if not already set
            if (!ActualDate.HasValue)
                ActualDate = DateTime.UtcNow;

            MarkAsModified(userId);

            AddDomainEvent(new TodoItemCompletedDomainEvent(Id, userId));
        }

        public void MarkAsInProgress(Guid userId)
        {
            if (Status == TodoStatus.Done)
                throw new BusinessRuleViolationException("Cannot reopen a completed todo");

            Status = TodoStatus.InProgress;
            CompletedAt = null;
            MarkAsModified(userId);
        }

        public void MarkAsTodo(Guid userId, DateTime? actualDate = null)
        {
            Status = TodoStatus.Todo;
            CompletedAt = null;
            // Reopening retains the historical date unless the same edit corrects it.
            ActualDate = actualDate ?? ActualDate;
            MarkAsModified(userId);
        }

        public void AddTag(string tagName, Guid userId)
        {
            if (string.IsNullOrWhiteSpace(tagName))
                throw new InvalidValueObjectException(nameof(TodoItem), "Tag name cannot be empty");

            if (_tags.Any(t => t.Name.Equals(tagName, StringComparison.OrdinalIgnoreCase)))
                throw new BusinessRuleViolationException($"Tag '{tagName}' already exists on this todo");

            var tag = new TodoItemTag { Id = Guid.NewGuid(), Name = tagName.Trim() };
            _tags.Add(tag);
            MarkAsModified(userId);
        }

        public void RemoveTag(string tagName, Guid userId)
        {
            var tag = _tags.FirstOrDefault(t =>
                t.Name.Equals(tagName, StringComparison.OrdinalIgnoreCase));

            if (tag == null)
                throw new EntityNotFoundException(nameof(TodoItemTag), tagName);

            _tags.Remove(tag);
            MarkAsModified(userId);
        }

        public void ClearTags(Guid userId)
        {
            _tags.Clear();
            MarkAsModified(userId);
        }

        public void SetSharedWith(IEnumerable<Guid> userIds, Guid userId)
        {
            var previous = _sharedWith.ToDictionary(s => s.SharedWithUserId, s => s.FriendshipEpoch);
            _sharedWith.Clear();

            foreach (var shareUserId in userIds.Distinct())
            {
                if (shareUserId == Guid.Empty || shareUserId == UserId)
                    continue;

                _sharedWith.Add(new TodoItemShare
                {
                    TodoItemId = Id,
                    SharedWithUserId = shareUserId,
                    FriendshipEpoch = previous.GetValueOrDefault(shareUserId),
                });
            }

            CleanupWorkersOnAccessChange(_sharedWith.Select(s => s.SharedWithUserId));
            MarkAsModified(userId);
        }

        // Only newly granted access or an explicit new audience may acquire a new epoch.
        // An existing worker never transfers implicitly to another friendship.
        public void BindFriendshipEpochs(IReadOnlyDictionary<Guid, Guid?> grants)
        {
            foreach (var share in _sharedWith)
                if (grants.TryGetValue(share.SharedWithUserId, out var epoch))
                    share.FriendshipEpoch = epoch;
            foreach (var worker in _workers.Where(worker => worker.UserId != UserId &&
                         grants.TryGetValue(worker.UserId, out var epoch) && worker.FriendshipEpoch != epoch).ToArray())
            {
                _workers.Remove(worker);
                AddDomainEvent(new TodoWorkerRemovedDomainEvent(Id, worker.UserId));
            }
        }

        public void SetRequiredWorkers(int? value, Guid userId)
        {
            if (value.HasValue)
            {
                if (value.Value < 1)
                    throw new InvalidValueObjectException(nameof(TodoItem), "RequiredWorkers must be at least 1");

                if (_sharedWith.Any())
                {
                    var maxAllowed = 1 + _sharedWith.Count;
                    if (value.Value > maxAllowed)
                        throw new InvalidValueObjectException(
                            nameof(TodoItem),
                            $"RequiredWorkers cannot exceed 1 (owner) + {_sharedWith.Count} (shared users) = {maxAllowed}");
                }

                // Evict most-recently-joined workers when capacity shrinks
                var capacity = value.Value - 1; // owner occupies 1 slot
                if (_workers.Count > capacity)
                {
                    // Older rows can have equal timestamps. Break those ties consistently
                    // across reloads instead of relying on the database's materialization order.
                    var surplus = _workers.OrderByDescending(w => w.JoinedAt)
                        .ThenByDescending(w => w.UserId)
                        .Take(_workers.Count - capacity)
                        .ToArray();
                    foreach (var evicted in surplus)
                    {
                        _workers.Remove(evicted);
                        AddDomainEvent(new TodoWorkerRemovedDomainEvent(Id, evicted.UserId));
                    }
                }
            }

            RequiredWorkers = value;
            MarkAsModified(userId);
        }

        public void AddWorker(Guid workerUserId)
        {
            // On a normal task the owner is implicitly the primary worker, so they never hold a
            // worker row. A SUBTASK's "in work" is per-user instead (everyone, owner included, opts
            // in independently and is counted), so the owner may be added as a worker there.
            if (workerUserId == UserId && !IsSubtask)
                throw new BusinessRuleViolationException("Owner is always a worker on their own task");

            if (_workers.Any(w => w.UserId == workerUserId))
                throw new BusinessRuleViolationException("You are already working on this task");

            if (IsCapacityFull)
                throw new BusinessRuleViolationException("This task is already at full capacity");

            // Preserve join order at PostgreSQL's microsecond precision, even
            // when the clock repeats or a different instance is behind.
            var joinedAt = DateTime.UtcNow;
            if (_workers.Count > 0)
            {
                var last = _workers.Max(w => w.JoinedAt);
                if (joinedAt.Ticks / TimeSpan.TicksPerMicrosecond <= last.Ticks / TimeSpan.TicksPerMicrosecond)
                    joinedAt = last.AddMicroseconds(1);
            }

            _workers.Add(new TodoItemWorker
            {
                TodoItemId = Id,
                UserId = workerUserId,
                FriendshipEpoch = _sharedWith.FirstOrDefault(share => share.SharedWithUserId == workerUserId)?.FriendshipEpoch,
                JoinedAt = joinedAt,
            });

            // Touch the parent row so the capacity check is guarded by its xmin concurrency token:
            // adding a child worker row alone does not update this row, so two simultaneous joins
            // would both pass IsCapacityFull and both insert, exceeding RequiredWorkers. Forcing a
            // parent UPDATE makes the second concurrent SaveChanges fail the optimistic-concurrency
            // check instead of overfilling the task.
            MarkAsModified(workerUserId);

            AddDomainEvent(new TodoWorkerJoinedDomainEvent(Id, workerUserId));
        }

        public void RemoveWorker(Guid workerUserId)
        {
            var worker = _workers.FirstOrDefault(w => w.UserId == workerUserId)
                ?? throw new EntityNotFoundException(nameof(TodoItemWorker), workerUserId);

            _workers.Remove(worker);
            AddDomainEvent(new TodoWorkerLeftDomainEvent(Id, workerUserId));
        }

        /// <summary>Revokes one former friend's share and worker row, preserving every other participant.</summary>
        public bool RevokeSharedAccess(Guid revokedUserId, Guid? revokedEpoch = null)
        {
            if (revokedUserId == UserId)
                return false;

            var removedShares = _sharedWith.RemoveAll(share => share.SharedWithUserId == revokedUserId &&
                share.FriendshipEpoch == revokedEpoch);
            var worker = _workers.FirstOrDefault(item => item.UserId == revokedUserId &&
                item.FriendshipEpoch == revokedEpoch);
            if (worker != null)
            {
                _workers.Remove(worker);
                AddDomainEvent(new TodoWorkerRemovedDomainEvent(Id, revokedUserId));
            }

            if (removedShares == 0 && worker == null)
                return false;

            // Guard the child removals with the aggregate's xmin, including a repeated/backward clock tick.
            var previousUpdatedAt = UpdatedAt;
            MarkAsModified(UserId);
            if (previousUpdatedAt.HasValue && UpdatedAt!.Value <= previousUpdatedAt.Value)
                UpdatedAt = previousUpdatedAt.Value.AddTicks(TimeSpan.TicksPerMicrosecond);
            return true;
        }

        private void CleanupWorkersOnAccessChange(IEnumerable<Guid> allowedUserIds)
        {
            // Only legacy public rows still grant access dynamically to the owner's friends.
            if (IsPublic && AllFriendsSnapshotAt == null)
                return;
            // The owner always retains access to their own task, so their worker row — only ever
            // present on a SUBTASK (a normal task's owner is implicitly working, never a worker
            // row; see AddWorker) — must never be evicted by a share/visibility change. Without
            // including UserId here, re-syncing a subtask's inherited shares from the parent
            // (SyncInheritedFromParent → SetSharedWith) dropped the owner's "in work" status
            // whenever the parent task was edited or its visibility changed.
            var allowed = new HashSet<Guid>(allowedUserIds) { UserId };
            var toEvict = _workers.Where(w => !allowed.Contains(w.UserId)).ToList();
            foreach (var worker in toEvict)
            {
                _workers.Remove(worker);
                AddDomainEvent(new TodoWorkerRemovedDomainEvent(Id, worker.UserId));
            }
        }
    }
}
