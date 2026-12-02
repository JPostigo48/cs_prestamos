import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { BLOCK_REASONS, type BlockReason } from '../../domain/institutional-block.js';

export class InstitutionalBlockDto {
  @ApiProperty({ type: Boolean }) @IsBoolean() blocked!: boolean;
  @ApiPropertyOptional({ enum: BLOCK_REASONS }) @IsOptional() @IsEnum(BLOCK_REASONS) reason?: BlockReason;
  @ApiProperty({ type: String, minLength: 1, maxLength: 2000 }) @IsString() @Length(1, 2000) justification!: string;
}
