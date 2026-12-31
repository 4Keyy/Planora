using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Planora.Messaging.Infrastructure.Persistence.Configurations;

internal sealed class DirectChatConfiguration :
    IEntityTypeConfiguration<DirectChat>, IEntityTypeConfiguration<DirectChatEntry>,
    IEntityTypeConfiguration<ErasedChatParticipant>
{
    public void Configure(EntityTypeBuilder<ErasedChatParticipant> b)
    {
        b.ToTable("erased_chat_participants");
        b.HasKey(c => c.UserId);
        b.Property(c => c.UserId).ValueGeneratedNever();
    }

    public void Configure(EntityTypeBuilder<DirectChat> b)
    {
        b.ToTable("direct_chats", table =>
        {
            table.HasCheckConstraint("ck_chat_pair", "\"FirstId\" < \"SecondId\"");
            table.HasCheckConstraint("ck_chat_sequence",
                "((\"LastSeq\" >= 1) AND (\"LastSeq\" <= '9007199254740991'::bigint) AND ((\"FirstReadSeq\" >= 0) AND (\"FirstReadSeq\" <= \"LastSeq\")) AND ((\"SecondReadSeq\" >= 0) AND (\"SecondReadSeq\" <= \"LastSeq\")))");
        });
        b.HasKey(c => c.Id);
        b.HasIndex(c => new { c.FirstId, c.SecondId, c.Epoch }).IsUnique();
        b.HasIndex(c => new { c.FirstId, c.LastAtUtc, c.Id });
        b.HasIndex(c => new { c.SecondId, c.LastAtUtc, c.Id });
    }

    public void Configure(EntityTypeBuilder<DirectChatEntry> b)
    {
        b.ToTable("direct_chat_entries", table => table.HasCheckConstraint("ck_chat_entry_order",
            "((\"Seq\" >= 1) AND (\"Seq\" <= '9007199254740991'::bigint) AND ((\"RootSeq\" >= 1) AND (\"RootSeq\" <= \"Seq\")) AND ((\"ReplyToSeq\" IS NULL) OR ((\"ReplyToSeq\" >= 1) AND (\"ReplyToSeq\" <= (\"Seq\" - 1)))))"));
        b.HasKey(m => m.Id);
        b.Property(m => m.Body).HasMaxLength(2000);
        b.HasOne<DirectChat>().WithMany().HasForeignKey(m => m.ChatId).OnDelete(DeleteBehavior.Cascade);
        b.HasIndex(m => new { m.ChatId, m.Seq }).IsUnique();
        b.HasIndex(m => new { m.SenderId, m.CommandId }).IsUnique();
        b.HasIndex(m => new { m.ChatId, m.RootSeq, m.Seq });
    }
}
