namespace Planora.Auth.Infrastructure.Persistence.Configurations;

// At most one active pass per account. No raw bearer, email or profile snapshot.
internal sealed class FriendCode
{
    public Guid OwnerId { get; set; }
    public Guid Version { get; set; }
    public required string Digest { get; set; }
    public DateTimeOffset ExpiresAtUtc { get; set; }
}

internal sealed class FriendCodeConfiguration : IEntityTypeConfiguration<FriendCode>
{
    public void Configure(EntityTypeBuilder<FriendCode> builder)
    {
        builder.ToTable("FriendCodes");
        builder.HasKey(c => c.OwnerId);
        builder.Property(c => c.OwnerId).ValueGeneratedNever();
        builder.Property(c => c.Digest).HasMaxLength(64).IsRequired();
        builder.HasIndex(c => c.Digest).IsUnique();
        builder.HasOne<User>().WithOne().HasForeignKey<FriendCode>(c => c.OwnerId).OnDelete(DeleteBehavior.Cascade);
    }
}
