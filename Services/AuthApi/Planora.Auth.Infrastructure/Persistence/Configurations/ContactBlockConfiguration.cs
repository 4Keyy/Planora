namespace Planora.Auth.Infrastructure.Persistence.Configurations;

internal sealed class ContactBlock
{
    public Guid OwnerId { get; set; }
    public Guid TargetId { get; set; }
    public DateTimeOffset BlockedAt { get; set; }

    public static IQueryable<ContactBlock> Between(AuthDbContext context, Guid a, Guid b) =>
        context.Set<ContactBlock>().Where(block =>
            (block.OwnerId == a && block.TargetId == b) || (block.OwnerId == b && block.TargetId == a));
}

internal sealed class ContactBlockConfiguration : IEntityTypeConfiguration<ContactBlock>
{
    public void Configure(EntityTypeBuilder<ContactBlock> builder)
    {
        builder.ToTable("ContactBlocks", table =>
            table.HasCheckConstraint("CK_ContactBlocks_NotSelf", "\"OwnerId\" <> \"TargetId\""));
        builder.HasKey(block => new { block.OwnerId, block.TargetId });
        builder.HasOne<User>().WithMany().HasForeignKey(block => block.OwnerId).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<User>().WithMany().HasForeignKey(block => block.TargetId).OnDelete(DeleteBehavior.Cascade);
    }
}
