using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Messaging.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddDirectChats : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "erased_chat_participants",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_erased_chat_participants", x => x.UserId);
                });

            migrationBuilder.CreateTable(
                name: "direct_chats",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    FirstId = table.Column<Guid>(type: "uuid", nullable: false),
                    SecondId = table.Column<Guid>(type: "uuid", nullable: false),
                    Epoch = table.Column<Guid>(type: "uuid", nullable: false),
                    LastSeq = table.Column<long>(type: "bigint", nullable: false),
                    LastAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    FirstReadSeq = table.Column<long>(type: "bigint", nullable: false),
                    SecondReadSeq = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_direct_chats", x => x.Id);
                    table.CheckConstraint("ck_chat_pair", "\"FirstId\" < \"SecondId\"");
                    table.CheckConstraint("ck_chat_sequence", "((\"LastSeq\" >= 1) AND (\"LastSeq\" <= '9007199254740991'::bigint) AND ((\"FirstReadSeq\" >= 0) AND (\"FirstReadSeq\" <= \"LastSeq\")) AND ((\"SecondReadSeq\" >= 0) AND (\"SecondReadSeq\" <= \"LastSeq\")))");
                });

            migrationBuilder.CreateTable(
                name: "direct_chat_entries",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ChatId = table.Column<Guid>(type: "uuid", nullable: false),
                    SenderId = table.Column<Guid>(type: "uuid", nullable: false),
                    CommandId = table.Column<Guid>(type: "uuid", nullable: false),
                    Seq = table.Column<long>(type: "bigint", nullable: false),
                    ReplyToSeq = table.Column<long>(type: "bigint", nullable: true),
                    RootSeq = table.Column<long>(type: "bigint", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    Body = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    TaskId = table.Column<Guid>(type: "uuid", nullable: true),
                    Deleted = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_direct_chat_entries", x => x.Id);
                    table.CheckConstraint("ck_chat_entry_order", "((\"Seq\" >= 1) AND (\"Seq\" <= '9007199254740991'::bigint) AND ((\"RootSeq\" >= 1) AND (\"RootSeq\" <= \"Seq\")) AND ((\"ReplyToSeq\" IS NULL) OR ((\"ReplyToSeq\" >= 1) AND (\"ReplyToSeq\" <= (\"Seq\" - 1)))))");
                    table.ForeignKey(
                        name: "FK_direct_chat_entries_direct_chats_ChatId",
                        column: x => x.ChatId,
                        principalTable: "direct_chats",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_direct_chat_entries_ChatId_RootSeq_Seq",
                table: "direct_chat_entries",
                columns: new[] { "ChatId", "RootSeq", "Seq" });

            migrationBuilder.CreateIndex(
                name: "IX_direct_chat_entries_ChatId_Seq",
                table: "direct_chat_entries",
                columns: new[] { "ChatId", "Seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_direct_chat_entries_SenderId_CommandId",
                table: "direct_chat_entries",
                columns: new[] { "SenderId", "CommandId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_direct_chats_FirstId_LastAtUtc_Id",
                table: "direct_chats",
                columns: new[] { "FirstId", "LastAtUtc", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_direct_chats_FirstId_SecondId_Epoch",
                table: "direct_chats",
                columns: new[] { "FirstId", "SecondId", "Epoch" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_direct_chats_SecondId_LastAtUtc_Id",
                table: "direct_chats",
                columns: new[] { "SecondId", "LastAtUtc", "Id" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "erased_chat_participants");

            migrationBuilder.DropTable(
                name: "direct_chat_entries");

            migrationBuilder.DropTable(
                name: "direct_chats");
        }
    }
}
