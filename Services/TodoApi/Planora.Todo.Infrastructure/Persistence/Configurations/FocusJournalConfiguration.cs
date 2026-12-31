namespace Planora.Todo.Infrastructure.Persistence.Configurations;

internal sealed class FocusJournalConfiguration :
    IEntityTypeConfiguration<FocusJournal>, IEntityTypeConfiguration<FocusSession>,
    IEntityTypeConfiguration<FocusInterval>, IEntityTypeConfiguration<FocusReceipt>,
    IEntityTypeConfiguration<FocusPlan>, IEntityTypeConfiguration<FocusPlanItem>,
    IEntityTypeConfiguration<ErasedFocusOwner>
{
    public void Configure(EntityTypeBuilder<ErasedFocusOwner> b)
    {
        b.ToTable("erased_focus_owners", "todo");
        b.HasKey(x => x.OwnerId);
        b.Property(x => x.OwnerId).ValueGeneratedNever();
    }

    public void Configure(EntityTypeBuilder<FocusJournal> b)
    {
        b.ToTable("focus_journals", "todo");
        b.HasKey(x => x.OwnerId);
        b.Property(x => x.OwnerId).ValueGeneratedNever();
        b.Property(x => x.Revision).IsConcurrencyToken();
    }

    public void Configure(EntityTypeBuilder<FocusSession> b)
    {
        b.ToTable("focus_sessions", "todo", table =>
        {
            table.HasCheckConstraint("ck_focus_session_state", """
                (("EndedAtUtc" IS NULL) AND ("OpenOwnerId" IS NOT NULL) AND ("OpenOwnerId" = "OwnerId")
                    AND (("RunningSinceUtc" IS NULL) OR ("RunningSinceUtc" >= "StartedAtUtc")))
                OR (("EndedAtUtc" IS NOT NULL) AND ("EndedAtUtc" >= "StartedAtUtc")
                    AND ("OpenOwnerId" IS NULL) AND ("RunningSinceUtc" IS NULL))
                """);
        });
        b.HasKey(x => x.Id);
        b.HasOne<FocusJournal>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
        b.HasOne<TodoItem>().WithMany().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
        // PostgreSQL permits many NULLs, i.e. stopped sessions, but only one open session per owner.
        b.HasIndex(x => x.OpenOwnerId).IsUnique();
        b.HasIndex(x => new { x.OwnerId, x.EndedAtUtc });
    }

    public void Configure(EntityTypeBuilder<FocusInterval> b)
    {
        b.ToTable("focus_intervals", "todo", table =>
            table.HasCheckConstraint("ck_focus_interval_order", "\"EndedAtUtc\" > \"StartedAtUtc\""));
        b.HasKey(x => new { x.SessionId, x.StartedAtUtc });
        b.HasOne<FocusSession>().WithMany().HasForeignKey(x => x.SessionId).OnDelete(DeleteBehavior.Cascade);
    }

    public void Configure(EntityTypeBuilder<FocusReceipt> b)
    {
        b.ToTable("focus_receipts", "todo");
        b.HasKey(x => new { x.OwnerId, x.CommandId });
        b.Property(x => x.Fingerprint).HasMaxLength(64);
        b.HasIndex(x => new { x.OwnerId, x.AcceptedAtUtc });
        b.HasOne<FocusJournal>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
        b.HasOne<FocusSession>().WithMany().HasForeignKey(x => x.SessionId).OnDelete(DeleteBehavior.Cascade);
        b.HasOne<FocusSession>().WithMany().HasForeignKey(x => x.PreviousSessionId).OnDelete(DeleteBehavior.Cascade);
        b.HasOne<FocusPlan>().WithMany().HasForeignKey(x => x.PlanId).OnDelete(DeleteBehavior.Cascade);
    }

    public void Configure(EntityTypeBuilder<FocusPlan> b)
    {
        b.ToTable("focus_plans", "todo");
        b.HasKey(x => x.Id);
        b.HasIndex(x => x.OwnerId).IsUnique();
        b.Property(x => x.TimeZone).HasMaxLength(64);
        b.HasOne<FocusJournal>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
    }

    public void Configure(EntityTypeBuilder<FocusPlanItem> b)
    {
        b.ToTable("focus_plan_items", "todo");
        b.HasKey(x => new { x.PlanId, x.TaskId });
        b.HasOne<FocusPlan>().WithMany().HasForeignKey(x => x.PlanId).OnDelete(DeleteBehavior.Cascade);
        b.HasOne<TodoItem>().WithMany().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
    }
}
