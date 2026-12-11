import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { RegisterDto, LoginDto } from './dto/auth.dto';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    // Check if user exists
    const existingUser = await this.prisma.user.findUnique({
      where: { nickname: dto.nickname },
    });

    if (existingUser) {
      throw new UnauthorizedException('Nickname already exists');
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(dto.password, 10);

    // Create user
    const user = await this.prisma.user.create({
      data: {
        nickname: dto.nickname,
        password: hashedPassword,
        email: dto.email,
      },
    });

    // Generate token
    const token = this.jwtService.sign({ userId: user.id, nickname: user.nickname });

    return {
      access_token: token,
      user: {
        id: user.id,
        nickname: user.nickname,
        email: user.email,
      },
    };
  }

  async login(dto: LoginDto) {
    // Find user
    const user = await this.prisma.user.findUnique({
      where: { nickname: dto.nickname },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(dto.password, user.password);

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Generate token
    const token = this.jwtService.sign({ userId: user.id, nickname: user.nickname });

    return {
      access_token: token,
      user: {
        id: user.id,
        nickname: user.nickname,
        email: user.email,
      },
    };
  }

  async validateUser(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
    });
  }
}